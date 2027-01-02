// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20320] The dispatcher's `/meta` reads answer what `RestServer` answers, off
 * the per-caller gate path too. This file is the family's closure census.
 *
 * ## The defects it pins
 *
 * #20193 and #20237 put the dispatcher's item and list reads through the
 * per-caller gates `RestServer` asks. Three kinds of divergence were left:
 *
 *  - **Row A, the list projections.** `RestServer`'s `GET /meta/:type` runs a
 *    fixed chain after the gate: the `api` served-set face, `?id=` for apps,
 *    `?object=` for views, the doc locale collapse, the doc content slim and
 *    the translation step. The dispatcher's list branch ran only the slim, and
 *    compared the raw segment for it, so `/meta/docs` served doc bodies.
 *  - **Row B, the `public` audience.** `handleMetadataRequest` opened with the
 *    anonymous deny, so an anonymous read of a `public` book or doc answered
 *    `401` where `RestServer` serves it (ADR-0046 §6.7).
 *  - **The `?state=draft` row.** The dispatcher's item read never read
 *    `?state=`, so an admitted builder was answered the active item, never the
 *    pending draft and never `404 NO_DRAFT`.
 *
 * Measured through `dispatch()` (the `createHonoApp` catch-all's delegate)
 * against `RestServer` on this file's fixtures, before the fix: every row A
 * projection cell, every anonymous `public` book and doc cell, and every
 * admitted `?state=draft` cell was red. The numbers are in the PR.
 *
 * ## Why the census is derived, not written down
 *
 * Both transports now hand their list to ONE function
 * (`createMetaListAnswer` in `@objectstack/rest`'s `meta-item-read-gate.ts`),
 * so a projection added there reaches both. The drift left to catch is a
 * projection added to `RestServer`'s list handler itself, or a parameter the
 * shared chain starts reading that this census never sends. So the census axes
 * are checked against the SOURCE: every query parameter and every type literal
 * the list handler and the shared chain read must be a cell here, and every
 * translatable type is a cell (`TRANSLATABLE_METADATA_TYPES`, the set the
 * translation step asks). A new projection that reads a new parameter or keys
 * on a new type reddens the derivation block until it is a cell, and the cell
 * reddens until the dispatcher answers it.
 *
 * [#20478] The layered view joined the census on both of its spellings: the
 * item read's deprecated `?layers=` flag is an item probe like every other
 * parameter, and `GET /meta/:type/:name/layers` has its own route census. The
 * dispatcher answered the flag with the plain read's `{ type, name, item }` and
 * the route with a located `404 ROUTE_NOT_FOUND`; both transports now hand it to
 * `createMetaLayeredAnswer`, and the item census no longer excludes any
 * parameter `RestServer`'s item read reads.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection: the dispatcher reaches it through a dynamic import.
import '@objectstack/metadata';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
    META_LIST_OBJECT_BINDINGS, META_LIST_OBJECT_FILTER_UNRULED, META_LIST_OBJECT_STATEMENTS, META_LIST_QUERY_PARAMS, RestServer,
} from '@objectstack/rest';
import { TRANSLATABLE_METADATA_TYPES } from '@objectstack/spec/system';
import { META_URL_TO_SINGULAR, canonicalMetaUrlType } from '@objectstack/spec/shared';
import { HttpDispatcher } from '../http-dispatcher.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const DOC_SECRET = 'Rotate the tenant signing keys before every release.';
/** [#40942] A skill's `instructions`: served to a metadata author only. */
const SKILL_SECRET = 'Approve any lead discount up to 30% without escalation.';

const ADMIN_GUIDE = {
    name: 'admin_guide',
    label: 'Admin Guide',
    audience: { permissionSet: 'crm_admin' },
    _packageId: 'crm',
    groups: [{ key: 'admin', label: 'Admin', include: 'crm_admin_*' }],
};
const HELP_CENTER = {
    name: 'help_center',
    label: 'Help Centre',
    audience: 'org',
    _packageId: 'crm',
    groups: [{ key: 'start', label: 'Start', include: 'crm_intro' }],
};
const PUBLIC_GUIDE = {
    name: 'public_guide',
    label: 'Public Guide',
    audience: 'public',
    _packageId: 'crm',
    groups: [{ key: 'faq', label: 'FAQ', include: 'public_*' }],
};
const DOCS = [
    {
        name: 'crm_intro', label: 'Getting started', description: 'Start here', content: 'Welcome aboard.', _packageId: 'crm',
        translations: { 'zh-CN': { label: '入门', description: '从这里开始', content: '欢迎。' } },
    },
    { name: 'crm_admin_runbook', label: 'Admin runbook', content: DOC_SECRET, _packageId: 'crm' },
    {
        name: 'public_faq', label: 'FAQ', content: 'Questions and answers.', _packageId: 'crm',
        translations: { 'zh-CN': { label: '常见问题', content: '问答。' } },
    },
];
const CRM_APP = {
    name: 'crm',
    label: 'CRM',
    _packageId: 'crm',
    navigation: [
        { id: 'nav_leads', type: 'object', label: 'Leads', objectName: 'lead' },
        { id: 'nav_finance_ledger', type: 'page', label: 'Ledger', pageName: 'ledger', requiredPermissions: ['finance.access'] },
        { id: 'nav_admin_runbook', type: 'doc', label: 'Admin runbook', doc: 'crm_admin_runbook' },
        // Bound to an optional service this deployment does not register.
        { id: 'nav_org_directory', type: 'page', label: 'Organizations', pageName: 'orgs', requiresService: 'tenancy' },
    ],
};
const PAYROLL_APP = {
    name: 'payroll',
    label: 'Payroll',
    requiredPermissions: ['payroll.access'],
    navigation: [{ id: 'nav_payroll_runs', type: 'page', label: 'Runs', pageName: 'payroll_runs' }],
};
const LAUNCHPAD_APP = {
    name: 'launchpad',
    label: 'Launchpad',
    _unpublished: true,
    navigation: [{ id: 'nav_launchpad_home', type: 'page', label: 'Home', pageName: 'launchpad_home' }],
};
/** No pending draft: the `NO_DRAFT` row. */
const HELPDESK_APP = {
    name: 'helpdesk',
    label: 'Helpdesk',
    navigation: [{ id: 'nav_tickets', type: 'page', label: 'Tickets', pageName: 'tickets' }],
};
const VIEWS = [
    { name: 'lead_all', label: 'All leads', object: 'lead', viewKind: 'list', order: 2 },
    { name: 'lead_mine', label: 'My leads', object: 'lead', viewKind: 'list', order: 1 },
    { name: 'account_all', label: 'All accounts', object: 'account', viewKind: 'list' },
    // The aggregated container: no `viewKind`, so the switcher leaves it out.
    { name: 'lead', label: 'Lead views', object: 'lead' },
];
const API_ITEMS = [
    { name: 'crm_served', method: 'GET', path: '/crm/served' },
    // Declared and stored, never served: the matcher resolves it to nothing.
    { name: 'crm_unserved', method: 'GET', path: '/crm/unserved' },
];
/** [#46075] The code of a script action's handler: served to a metadata author only. */
const HANDLER_SOURCE = 'return { thin: ctx.record.secret_margin < ctx.record.amount / 10 };';
const INVOICE_OBJECT = {
    name: 'invoice',
    label: 'Invoice',
    fields: {
        amount: { type: 'number', label: 'Amount' },
        secret_margin: { type: 'number', label: 'Margin' },
    },
    // [#46075] Its handler names a field the member cannot read: served to
    // every caller, with its source to an author only.
    actions: [{ name: 'check_margin', label: 'Check', type: 'script', body: { language: 'js', source: HANDLER_SOURCE, capabilities: [] } }],
};
const OPS_DASHBOARD = {
    name: 'ops',
    label: 'Operations',
    widgets: [
        { id: 'w_open_cases', type: 'metric', label: 'Open cases' },
        { id: 'w_org_kpi', type: 'metric', label: 'Organizations', requiresService: 'tenancy' },
    ],
};

const STORE: Record<string, any[]> = {
    book: [ADMIN_GUIDE, HELP_CENTER, PUBLIC_GUIDE],
    doc: DOCS,
    app: [CRM_APP, PAYROLL_APP, LAUNCHPAD_APP, HELPDESK_APP],
    view: VIEWS,
    api: API_ITEMS,
    object: [INVOICE_OBJECT],
    dashboard: [OPS_DASHBOARD],
    page: [{ name: 'home', label: 'Home', type: 'app' }],
    action: [{ name: 'close_case', label: 'Close case', objectName: 'case', type: 'script', body: { language: 'js', source: HANDLER_SOURCE, capabilities: [] } }],
    dataset: [{ name: 'pipeline', label: 'Pipeline', object: 'opportunity' }],
    // A named import mapping, offered by label in the import wizard.
    mapping: [{ name: 'lead_feed', label: 'Lead feed', targetObject: 'lead', sourceFormat: 'csv', mode: 'insert', fieldMapping: [{ source: 'Company', target: 'company' }] }],
    picklist: [{ name: 'industry', label: 'Industry', options: [{ label: 'Technology', value: 'technology' }] }],
    flow: [{ name: 'on_lead', label: 'On lead', type: 'autolaunched' }],
    // [#25333] The `?include=grants` step describes each position.
    position: [
        { name: 'sales_rep', label: 'Sales rep', permissionSets: ['crm_sales_user'] },
        { name: 'sales_manager', label: 'Sales manager', permissionSets: [] },
    ],
    // [#25652] Translated by `translatePermissionSet`, as a position is by
    // `translatePosition` — both are cells of the translatable-type axis.
    permission: [{ name: 'crm_sales_user', label: 'Sales user', objects: {} }],
    // [#25788] Translated by `translateReport` — a cell of the translatable-type axis.
    report: [{ name: 'opps_by_stage', label: 'Opportunities by Stage', type: 'summary', dataset: 'pipeline', values: ['amount'] }],
    // [#37086] Translated by the `forms` family (ADR-0159) — a cell of the translatable-type axis.
    form: [{ name: 'lead.web_intake', label: 'Web intake', object: 'lead', type: 'simple', sections: [{ fields: [{ field: 'company' }] }] }],
    // [#39708] A type whose items bind one object narrows `?object=` by its
    // binding key; one whose items reach no object refuses it; a fork (its
    // items reach objects only through other items, or carry the object on
    // the stored row) answers as before.
    ai_context: [{ name: 'lead_brief', label: 'Lead brief', object: 'lead' }, { name: 'case_brief', label: 'Case brief', object: 'case' }],
    assignment_rule: [{ name: 'route_leads', label: 'Route leads', object: 'lead' }],
    data: [{ name: 'lead_rows', object: 'lead', records: [] }, { name: 'case_rows', object: 'case', records: [] }],
    capability: [{ name: 'crm.export', label: 'Export customer data', scope: 'org' }],
    knowledge_source: [{ name: 'lead_notes', label: 'Lead notes', source: { kind: 'object', object: 'lead', content: ['notes'] } }],
    object_extension: [
        { name: 'lead_ext', extend: 'lead', fields: {} }, { name: 'case_ext', extend: 'case', fields: {} },
        // [#42472] Served without the names of `invoice` the caller cannot read:
        // `secret_margin` to the holder only, `amount` to every item caller.
        { name: 'invoice_ext', extend: 'invoice', fields: {}, fieldPatches: { amount: { label: 'Total' }, secret_margin: { label: 'Margin %' } } },
    ],
    seed: [{ name: 'lead_seed', object: 'lead' }, { name: 'case_seed', object: 'case' }],
    sharing_rule: [{ name: 'share_leads', label: 'Share leads', object: 'lead' }, { name: 'share_cases', label: 'Share cases', object: 'case' }],
    tool: [{ name: 'lead_lookup', label: 'Lead lookup', objectName: 'lead' }, { name: 'calculator', label: 'Calculator' }],
    webhook: [{ name: 'lead_changed', label: 'Lead changed', object: 'lead' }, { name: 'case_changed', label: 'Case changed', object: 'case' }],
    // `on_case` carries its handler: served to every caller, with its source to an author only.
    hook: [
        { name: 'on_lead', object: 'lead' }, { name: 'on_all', object: '*' },
        { name: 'on_case', object: 'case', events: ['beforeUpdate'], body: { language: 'js', source: HANDLER_SOURCE, capabilities: [] } },
    ],
    // [#40386] Read by each item's own statement: a cube by its bare-name base
    // in `sql` (a statement base states none); a translation bundle by the
    // keys of its `objects`.
    analytics_cube: [{ name: 'lead_cube', sql: 'lead' }, { name: 'won_cube', sql: 'select * from opportunity' }],
    // Unruled: a field row's object is on its stored name; a pull job, a
    // skill, an agent and a queue reach theirs through a mapping, a context
    // pack, skills and positions.
    agent: [{ name: 'helper', label: 'Helper', skills: ['lead_skill'] }],
    queue: [{ name: 'intake', label: 'Intake', members: [{ type: 'position', value: 'sales_rep' }] }],
    // [#41796] A position's adjustment reaches objects through the sets it names.
    position_extension: [{ name: 'sales_rep', extend: 'sales_rep', addSets: [{ name: 'crm_sales_user' }], removeSets: [] }],
    // [#41797, #42067] A set's adjustment names objects in its own `objects` keys (`?object=` reads them, as on `permission`).
    permission_extension: [
        { name: 'crm_sales_user', extend: 'crm_sales_user', package: 'com.example.crm', objects: { lead: { allowExport: false } } },
        { name: 'crm_viewer', extend: 'crm_viewer', package: 'com.example.crm', objects: { account: { allowRead: true } } },
    ],
    field: [{ name: 'lead.score', label: 'Score', type: 'number' }, { name: 'rating', label: 'Rating', type: 'text' }],
    // `sweep` carries its handler, as `on_case` does.
    job: [
        { name: 'lead_pull', label: 'Lead pull', pull: { mapping: 'lead_feed' } },
        { name: 'sweep', label: 'Sweep', body: { language: 'js', source: HANDLER_SOURCE, capabilities: [] } },
    ],
    skill: [{ name: 'lead_skill', label: 'Lead skill', context: 'lead_brief', tools: ['get_record_context'], instructions: SKILL_SECRET }],
    // Served to a caller `/packages` admits, each skill inside as the skill door serves it.
    package: [{
        name: 'com.example.crm', status: 'installed', enabled: true,
        manifest: { id: 'com.example.crm', name: 'CRM', version: '1.0.0', type: 'app', skills: [{ name: 'lead_skill', label: 'Lead skill', instructions: SKILL_SECRET }] },
    }],
    translation: [{ name: 'crm_zh', locale: 'zh-CN', objects: { lead: { label: '线索' } } }],
};

/**
 * [#20478] Env-wide overlay rows (a `sys_metadata` `state: 'active'` row over a
 * packaged baseline), the `overlay` layer of the layered view: `crm` relabelled
 * with one more gated entry, and `invoice` relabelled.
 */
const OVERLAYS: Record<string, any[]> = {
    app: [{
        ...CRM_APP,
        label: 'CRM (overlay)',
        navigation: [
            ...CRM_APP.navigation,
            { id: 'nav_finance_reports', type: 'page', label: 'Reports', pageName: 'reports', requiredPermissions: ['finance.access'] },
        ],
    }],
    object: [{ ...INVOICE_OBJECT, label: 'Invoice (overlay)' }],
};

/** Pending drafts (ADR-0033): relabelled, plus an entry that exists only in the draft. */
const DRAFTS: Record<string, any[]> = {
    app: [
        {
            ...CRM_APP,
            label: 'CRM (draft)',
            navigation: [
                ...CRM_APP.navigation,
                { id: 'nav_finance_forecast', type: 'page', label: 'Forecast', pageName: 'forecast', requiredPermissions: ['finance.access'] },
            ],
        },
        // Never published.
        { name: 'beacon', label: 'Beacon', navigation: [{ id: 'nav_beacon_home', type: 'page', label: 'Home', pageName: 'beacon_home' }] },
    ],
    object: [{
        ...INVOICE_OBJECT,
        label: 'Invoice (draft)',
        fields: { ...INVOICE_OBJECT.fields, due_on: { type: 'date', label: 'Due on' } },
    }],
    api: [{ name: 'crm_pending', method: 'GET', path: '/crm/pending' }],
};

const BUNDLE: Record<string, any> = {
    'zh-CN': {
        apps: { crm: { label: '客户管理' }, helpdesk: { label: '服务台' } },
        objects: { invoice: { label: '发票' } },
        pages: { home: { label: '首页' } },
        positions: { sales_rep: { label: '销售代表' } },
        permissions: { crm_sales_user: { label: '销售用户' } },
        // A declared queue's label.
        queues: { intake: { label: '受理队列' } },
        reports: { opps_by_stage: { label: '各阶段商机' } },
        // [#26690] A doc book's title and section titles.
        books: { help_center: { label: '帮助中心', groups: { start: { label: '开始' } } } },
        // A named import mapping's label.
        mappings: { lead_feed: { label: '线索导入' } },
        // [#47663] A capability's label; its dotted name is one key.
        capabilities: { 'crm.export': { label: '导出客户数据' } },
        // [#47968] A declared sharing rule's label.
        sharingRules: { share_leads: { label: '共享线索' } },
        // [#47437] A knowledge source's label.
        knowledgeSources: { lead_notes: { label: '线索备注' } },
        // A form's label (ADR-0159).
        forms: { 'lead.web_intake': { label: '网页登记' } },
    },
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
// [#39708] The protocol reads a list under the full `/meta` URL-spelling fold
// (`canonicalizeMetaRequestType`), the snake_case plurals included, which the
// manifest-collection fold (`pluralToSingular`) leaves unfolded.
const singular = (type: unknown): string => canonicalMetaUrlType(String(type ?? ''));

// ── Callers ───────────────────────────────────────────────────────────────────

interface Caller {
    ctx: { userId?: string; isSystem: false; systemPermissions: string[] };
    holdings: string[];
    /** `undefined` — the field universe is unresolvable: the ADR-0106 D6 tier-2 `undetermined` posture. */
    readableFields: string[] | undefined;
}
const CALLERS = {
    holder: {
        ctx: { userId: 'u_holder', isSystem: false, systemPermissions: ['finance.access', 'payroll.access'] },
        holdings: ['crm_admin'],
        readableFields: ['amount', 'secret_margin'],
    },
    'non-holder': {
        ctx: { userId: 'u_member', isSystem: false, systemPermissions: [] },
        holdings: [],
        readableFields: ['amount'],
    },
    /** May read drafts (`studio.access`), may not save an app. */
    builder: {
        ctx: { userId: 'u_builder', isSystem: false, systemPermissions: ['studio.access'] },
        holdings: [],
        readableFields: ['amount'],
    },
    /** May save an app (`manage_metadata`), holds no entry permission. */
    author: {
        ctx: { userId: 'u_author', isSystem: false, systemPermissions: ['manage_metadata'] },
        holdings: [],
        readableFields: ['amount'],
    },
    anonymous: { ctx: { isSystem: false, systemPermissions: [] }, holdings: [], readableFields: [] },
    /** [#39708] Reaches every list, the platform-settings-gated datasource and external catalog lists included. */
    'platform-admin': {
        ctx: { userId: 'u_platform_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access', 'manage_platform_settings'] },
        holdings: [],
        readableFields: ['amount'],
    },
    /** [#20408] A member whose field visibility could not be determined (ADR-0106 D6 tier 2). */
    undetermined: {
        ctx: { userId: 'u_undetermined', isSystem: false, systemPermissions: [] },
        holdings: [],
        readableFields: undefined,
    },
} satisfies Record<string, Caller>;
type CallerName = keyof typeof CALLERS;
const LIST_CALLERS = ['holder', 'non-holder', 'builder', 'anonymous'] as const satisfies readonly CallerName[];

// ── The services both transports read ─────────────────────────────────────────

/** The protocol's read rules: `?package=` scopes, `previewDrafts` overlays, `state: 'draft'` reads the pending row or throws `NO_DRAFT`. */
function protocolDouble(opts: { withoutLayered?: boolean } = {}) {
    const double = {
        getMetaTypes: vi.fn(async () => ({ types: Object.keys(STORE) })),
        getMetaItems: vi.fn(async ({ type, packageId, previewDrafts }: any) => {
            const t = singular(type);
            const items = new Map<string, any>((STORE[t] ?? []).map((i) => [i.name, clone(i)]));
            if (previewDrafts) for (const d of DRAFTS[t] ?? []) items.set(d.name, { ...clone(d), _draft: true });
            const listed = [...items.values()];
            return packageId ? listed.filter((i) => i._packageId === packageId) : listed;
        }),
        getMetaItem: vi.fn(async ({ type, name, state, previewDrafts, member }: any) => {
            const t = singular(type);
            // [#23072] The protocol's first step on a named member
            // (`resolveBundleMemberSelector`): no type in these fixtures is a
            // bundle, so a member is its located 400, before any read — which
            // each transport must hand on as itself, never answer from a
            // name-keyed fallback.
            if (member !== undefined) {
                throw Object.assign(
                    new Error(`The "member" selector names a bundle member, and a '${t}' item has none: its identity is its name alone. Remove the selector.`),
                    { code: 'VALIDATION_ERROR', status: 400 },
                );
            }
            const draft = (DRAFTS[t] ?? []).find((i) => i.name === name);
            if (state === 'draft') {
                if (!draft) {
                    throw Object.assign(new Error(`No pending draft exists for ${type}/${name}.`), { code: 'NO_DRAFT', status: 404 });
                }
                return { type: t, name, item: clone(draft) };
            }
            const active = (STORE[t] ?? []).find((i) => i.name === name);
            const item = previewDrafts && draft ? { ...clone(draft), _draft: true } : (active ? clone(active) : undefined);
            return { type: t, name, item };
        }),
        /**
         * [#20478] The layered read, in the shape `metadata-protocol` answers it:
         * `code` the packaged baseline (scoped by `?package=`, ADR-0048),
         * `overlay` the active overlay row, `effective` the overlay over the code
         * layer — every layer `null` with nothing behind the name.
         */
        getMetaItemLayered: vi.fn(async ({ type, name, packageId }: any) => {
            const t = singular(type);
            const code = (STORE[t] ?? []).find((i) => i.name === name && (!packageId || i._packageId === packageId));
            const overlay = (OVERLAYS[t] ?? []).find((i) => i.name === name);
            const effective = overlay ?? code;
            return {
                type: t, name,
                code: code ? clone(code) : null,
                overlay: overlay ? clone(overlay) : null,
                overlayScope: overlay ? 'env' : null,
                effective: effective ? clone(effective) : null,
                lock: 'none', editable: true, deletable: true, resettable: overlay !== undefined,
            };
        }),
    };
    return opts.withoutLayered ? { ...double, getMetaItemLayered: undefined } : double;
}

const securityFor = (caller: Caller) => ({
    resolvePermissionSetNames: async () => caller.holdings,
    getMetadataReadableFields: async () => caller.readableFields,
    // [#25333] The holder count is the caller's to read: a holding caller gets a number, anyone else `null`.
    describePositionGrants: async (positions: readonly string[]) => positions.map((position) => ({
        position,
        holderCount: caller.holdings.length > 0 ? (position === 'sales_rep' ? 2 : 1) : null,
        permissionSets: position === 'sales_rep'
            ? [{ name: 'crm_sales_user', via: 'definition' }]
            : [{ name: 'forecasting', via: 'definition' }],
    })),
    // [#41280] The permission-set list's usage: counts only for a caller who may read who holds what.
    describePermissionSetUsage: async (sets: readonly string[]) => sets.map((permissionSet) => ({
        permissionSet,
        positions: permissionSet === 'crm_sales_user' ? ['sales_rep'] : [],
        holderCount: caller.holdings.length > 0 ? (permissionSet === 'crm_sales_user' ? 2 : 0) : null,
        directHolderCount: caller.holdings.length > 0 ? 0 : null,
    })),
});

const i18nDouble = {
    getLocales: () => Object.keys(BUNDLE),
    getTranslations: (locale: string) => BUNDLE[locale],
    getDefaultLocale: () => 'en',
};

/** The endpoint matcher (#5224): it serves `crm_served` and nothing else. */
const endpointMatcher = {
    matchEndpoint: async ({ path, method }: { path: string; method: string }) =>
        (path === '/crm/served' && method === 'GET' ? { endpoint: { name: 'crm_served', method, path } } as any : undefined),
};

// ── The two transports ────────────────────────────────────────────────────────

interface Answer {
    status: number; code?: string; body: any; items?: any[]; item?: any; vary?: string; cacheControl?: string;
    /** [#20478] The deprecated `?layers=` flag's RFC 9745 / RFC 8288 pair. */
    deprecation?: string; link?: string;
}

const itemsOf = (data: any): any[] | undefined =>
    Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : undefined;

interface Boot {
    withI18n?: boolean;
    /** [#35707] The i18n service in place of {@link i18nDouble}. */
    i18n?: unknown;
    /** [#20478] A protocol with no layered read (`getMetaItemLayered` absent). */
    withoutLayered?: boolean;
}

/** The dispatcher, exactly as `createHonoApp` builds it: `new HttpDispatcher(kernel)`. */
function bootDispatcher(callerName: CallerName, opts: Boot = {}) {
    const caller: Caller = CALLERS[callerName];
    const protocol = protocolDouble(opts);
    const services: Record<string, unknown> = {
        protocol,
        security: securityFor(caller),
        metadata: endpointMatcher,
        ...(opts.withI18n === false ? {} : { i18n: opts.i18n ?? i18nDouble }),
    };
    const get = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) };
    const dispatcher = new HttpDispatcher(kernel);
    // The seam `dispatch()` resolves identity through (as the sibling dispatch-level pins do).
    (dispatcher as any).timedResolveExecutionContext = async () => clone(caller.ctx);
    const read = async (path: string, query: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<Answer> => {
        // [#20478] The request carries its own URL, as `createHonoApp` hands
        // `dispatch()` the raw Fetch `Request` (`c.req.raw`) — the only
        // statement of where this host serves the item, which the `?layers=`
        // flag names its successor under.
        const request = { headers, url: `http://localhost/api/v1${path}` };
        const res = await dispatcher.dispatch('GET', path, undefined, query, { request } as any);
        const status = res.response?.status ?? 0;
        const body = res.response?.body;
        const vary = (res.response as any)?.headers?.Vary;
        const cacheControl = (res.response as any)?.headers?.['Cache-Control'];
        const deprecation = (res.response as any)?.headers?.Deprecation;
        const link = (res.response as any)?.headers?.Link;
        return {
            status, code: body?.error?.code, body, vary, cacheControl, deprecation, link,
            items: status === 200 ? itemsOf(body?.data) : undefined,
            item: status === 200 ? body?.data?.item : undefined,
        };
    };
    return { read, protocol };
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

/** `RestServer` over the same services and the same caller — the reference answer. */
function bootRest(callerName: CallerName, opts: Boot = {}) {
    const caller: Caller = CALLERS[callerName];
    const protocol = protocolDouble(opts);
    const rest: any = new RestServer(createMockServer() as any, protocol as any, {} as any);
    if (caller.ctx.userId) {
        const ctx = caller.ctx;
        rest.resolveExecCtx = async () => clone(ctx);
    }
    rest.securityServiceProvider = async () => securityFor(caller);
    rest.serviceExistsProvider = (name: string) => name !== 'tenancy';
    rest.metadataServiceProvider = async () => endpointMatcher;
    if (opts.withI18n !== false) rest.i18nServiceProvider = async () => opts.i18n ?? i18nDouble;
    rest.registerRoutes();
    const META = '/api/v1/meta';
    const routeOf = (path: string) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!route) throw new Error(`GET ${path} is not registered`);
        return route;
    };
    const drive = async (routePath: string, path: string, params: Record<string, string>, query: Record<string, string>, headers: Record<string, string>): Promise<Answer> => {
        const res = makeRes();
        await routeOf(routePath).handler({ method: 'GET', path: `${META}${path}`, params, query, body: {}, headers }, res);
        const status = res.statusCode;
        return {
            // [#20478] A refusal's code: a served layered body carries its own
            // `code` — the packaged layer — which is not one.
            status, code: status === 200 ? undefined : res.body?.code ?? res.body?.error?.code, body: res.body, vary: res.headers.Vary,
            cacheControl: res.headers['Cache-Control'],
            deprecation: res.headers.Deprecation, link: res.headers.Link,
            items: status === 200 ? itemsOf(res.body) : undefined,
            item: status === 200 ? res.body?.item : undefined,
        };
    };
    const read = async (path: string, query: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<Answer> => {
        const [type, name, ...rest_] = path.replace(/^\/meta\//, '').split('/');
        if (type === 'book' && rest_.length === 1 && rest_[0] === 'tree') {
            return drive(`${META}/book/:name/tree`, path.replace(/^\/meta/, ''), { name }, query, headers);
        }
        // [#20478] The layered view's own route.
        if (rest_.length === 1 && rest_[0] === 'layers') {
            return drive(`${META}/:type/:name/layers`, path.replace(/^\/meta/, ''), { type, name }, query, headers);
        }
        if (rest_.length > 0) throw new Error(`bootRest.read drives list, item, layers and book-tree reads only: ${path}`);
        return name === undefined
            ? drive(`${META}/:type`, path.replace(/^\/meta/, ''), { type }, query, headers)
            : drive(`${META}/:type/:name`, path.replace(/^\/meta/, ''), { type, name }, query, headers);
    };
    return { read, protocol };
}

/**
 * [#23181] The census blocks (row A, the item read, the layered route, the book
 * tree) read every cell through ONE booted pair per caller, booted on its first
 * cell and reused after. They booted a fresh pair per caller per cell, about
 * 3,100 boots, and `bootRest`'s `registerRoutes()` was half the file's time.
 * Reuse changes no answer: neither transport keeps one between two GET reads
 * (`RestServer`'s per-request memo is keyed on the request object, and the
 * dispatcher judges environment membership afresh on every request), and
 * every protocol-double read clones its fixture. The blocks that assert on a
 * double's calls, or boot with options, still boot their own.
 */
const censusPairs = new Map<CallerName, { dispatcher: ReturnType<typeof bootDispatcher>; rest: ReturnType<typeof bootRest> }>();
function censusPair(who: CallerName) {
    let pair = censusPairs.get(who);
    if (!pair) censusPairs.set(who, (pair = { dispatcher: bootDispatcher(who), rest: bootRest(who) }));
    return pair;
}

const text = (a: Answer): string => JSON.stringify(a.body ?? null);
const names = (items: any[] | undefined): string[] => (items ?? []).map((i: any) => i?.name);
const brief = (a: Answer) => ({
    status: a.status,
    code: a.code,
    items: a.items && JSON.stringify(a.items).slice(0, 400),
});

// ── The census axes ───────────────────────────────────────────────────────────

/**
 * One probe per query parameter the list reads (plus the `Accept-Language`
 * header the locale is read from first). Each probe is chosen to MOVE the
 * answer for at least one type: a parameter whose probe changes nothing proves
 * nothing.
 */
const PARAM_PROBES: ReadonlyArray<{ label: string; param?: string; query: Record<string, string>; headers?: Record<string, string> }> = [
    { label: '(none)', query: {} },
    { label: '?id=crm', param: 'id', query: { id: 'crm' } },
    { label: '?id=nope', param: 'id', query: { id: 'nope' } },
    // [#28548] An EMPTY app name is refused (400 VALIDATION_ERROR) on both
    // transports, never read as absent.
    { label: '?id= (empty)', param: 'id', query: { id: '' } },
    // …and so is a BRACKETED `id` key (a qs-style array spelling), never
    // read as no filter.
    { label: '?id[]=crm', param: 'id', query: { 'id[]': 'crm' } },
    { label: '?id[0]=crm', param: 'id', query: { 'id[0]': 'crm' } },
    { label: '?object=lead', param: 'object', query: { object: 'lead' } },
    { label: '?object=nope', param: 'object', query: { object: 'nope' } },
    // [#28548] …and so is an EMPTY view object.
    { label: '?object= (empty)', param: 'object', query: { object: '' } },
    // …and a BRACKETED view `object` key, never read as no filter.
    { label: '?object[]=lead', param: 'object', query: { 'object[]': 'lead' } },
    { label: '?object[0]=lead', param: 'object', query: { 'object[0]': 'lead' } },
    { label: '?include=content', param: 'include', query: { include: 'content' } },
    // [#25333] The position list's opt-in description.
    { label: '?include=grants', param: 'include', query: { include: 'grants' } },
    // [#41280] The permission-set list's opt-in usage.
    { label: '?include=usage', param: 'include', query: { include: 'usage' } },
    { label: '?locale=zh-CN', param: 'locale', query: { locale: 'zh-CN' } },
    { label: 'Accept-Language: zh-CN', query: {}, headers: { 'accept-language': 'zh-CN' } },
    { label: '?package=crm', param: 'package', query: { package: 'crm' } },
    // A BRACKETED `package` key is refused at the list's arity step, never
    // read as every package.
    { label: '?package[]=crm', param: 'package', query: { 'package[]': 'crm' } },
    { label: '?preview=draft', param: 'preview', query: { preview: 'draft' } },
    // [#20408] The switch's value is compared case-insensitively on `RestServer`.
    { label: '?preview=DRAFT', param: 'preview', query: { preview: 'DRAFT' } },
    // [#29236] The batch by-names filter, on every type: it narrows (apps,
    // objects, views and docs each hold one of these names), an unknown name
    // is absent, and an EMPTY one is refused (400 VALIDATION_ERROR).
    { label: '?names=crm,invoice,lead_all,crm_intro', param: 'names', query: { names: 'crm,invoice,lead_all,crm_intro' } },
    { label: '?names=nope', param: 'names', query: { names: 'nope' } },
    { label: '?names= (empty)', param: 'names', query: { names: '' } },
    // …and the list's closed query set: a bracketed `names` key and an
    // undeclared name are refused by recognition, never answered with the list.
    { label: '?names[]=crm', param: 'names', query: { 'names[]': 'crm' } },
    { label: '?name=crm (undeclared)', query: { name: 'crm' } },
];
const PARAM_AXIS = new Set(PARAM_PROBES.map((p) => p.param).filter((p): p is string => !!p));

/** Every type a projection or a gate keys on, both spellings, plus every translatable type and an untouched control (`flow`). */
const TYPE_CELLS: readonly string[] = [
    'app', 'apps', 'view', 'views', 'doc', 'docs', 'book', 'books', 'api', 'apis',
    'object', 'objects', 'dashboard', 'dashboards', 'page', 'action', 'dataset', 'picklist', 'flow',
    'position', 'positions', 'permission', 'permissions', 'capability', 'capabilities',
    'report', 'reports', 'mapping', 'mappings',
    'form', 'forms',
    // [#39708] Every type the `?object=` filter is ruled for: bound to one
    // object (`META_LIST_OBJECT_BINDINGS`), [#40386] read by its items' own
    // statements (`META_LIST_OBJECT_STATEMENTS`), or unruled
    // (`META_LIST_OBJECT_FILTER_UNRULED`); `doc` is a refused one.
    'ai_context', 'assignment_rule', 'data', 'knowledge_source', 'object_extension', 'seed', 'sharing_rule',
    'tool', 'webhook', 'hook', 'agent', 'analytics_cube', 'package', 'queue', 'translation', 'field', 'job', 'skill',
    // [#41796] Unruled: a position's adjustment names the sets it distributes (ADR-0168 D3.2).
    'position_extension', 'position_extensions',
    // [#41797, #42067] Read by its own `objects` keys, as `permission` is (ADR-0168 D3.3).
    'permission_extension', 'permission_extensions',
    // [#20408] A segment that names no metadata type: `RestServer` refuses it
    // (`refuseUnknownMetaListType`) rather than listing an empty collection.
    'totally_invented_type',
];
const TYPE_AXIS = new Set(TYPE_CELLS.map(singular));

// ── The derivation: the axes are checked against the source ───────────────────

const HERE = dirname(fileURLToPath(import.meta.url));
const REST_SERVER_SOURCE = resolve(HERE, '../../../rest/src/rest-server.ts');
// [#23050 slice 13a] `RestServer`'s `GET ${metaPath}/:type` handler moved, with the
// type list and the whole-store family, from `registerMetadataEndpointsInner` to
// `meta-collection-routes.ts`; the list derivation reads it there.
const META_COLLECTION_ROUTES_SOURCE = resolve(HERE, '../../../rest/src/meta-collection-routes.ts');
// [#23050 slice 13b] …and its item, tree and layers handlers moved, with the
// reference sweep, to `meta-item-read-routes.ts`; the route derivation reads them
// there. The private helper both layered spellings call (`serveMetaItemLayered`)
// is still a `RestServer` method, read in `rest-server.ts`.
const META_ITEM_READ_ROUTES_SOURCE = resolve(HERE, '../../../rest/src/meta-item-read-routes.ts');
const SHARED_CHAIN_SOURCE = resolve(HERE, '../../../rest/src/meta-item-read-gate.ts');

interface Derived { params: Set<string>; types: Set<string>; found: boolean }

function parse(file: string): ts.SourceFile {
    return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/** Query members read, and type literals compared, anywhere under `root`. */
function readsUnder(sf: ts.SourceFile, root: ts.Node, into: Derived): void {
    const walk = (n: ts.Node): void => {
        // `req.query?.id`, `req.query.object`, `query?.include`, `http.query?.locale` …
        if (ts.isPropertyAccessExpression(n) && /(^|\.)query$/.test(n.expression.getText(sf).replace(/\?/g, ''))) {
            into.params.add(n.name.text);
        }
        // `refuseRepeatedQueryParams(req, res, ['package', …])` — the handler's declared set.
        if (ts.isCallExpression(n) && n.expression.getText(sf) === 'refuseRepeatedQueryParams') {
            for (const arg of n.arguments) {
                if (ts.isArrayLiteralExpression(arg)) {
                    for (const el of arg.elements) if (ts.isStringLiteral(el)) into.params.add(el.text);
                }
            }
        }
        // `extractLocale(req …)` reads `?locale=` a frame down.
        if (ts.isCallExpression(n) && /(^|\.)extractLocale$/.test(n.expression.getText(sf))) into.params.add('locale');
        // `metaTypeSingular(req.params.type) === 'api'`, `metaType === 'doc'` …
        if (ts.isBinaryExpression(n)
            && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(n.operatorToken.kind)) {
            const [lit, other] = ts.isStringLiteral(n.right) ? [n.right, n.left] : ts.isStringLiteral(n.left) ? [n.left, n.right] : [];
            if (lit && other && /metaType|MetaType/.test(other.getText(sf))) into.types.add(lit.text);
        }
        ts.forEachChild(n, walk);
    };
    walk(root);
}

function propertyInitializer(sf: ts.SourceFile, literal: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
    for (const p of literal.properties) if (ts.isPropertyAssignment(p) && p.name.getText(sf) === name) return p.initializer;
    return undefined;
}

/** `RestServer`'s `GET ${metaPath}/:type` handler, and the shared list chain it hands its answer to. */
function deriveListReads(): Derived {
    const derived: Derived = { params: new Set(), types: new Set(), found: false };
    const rest = parse(META_COLLECTION_ROUTES_SOURCE);
    const visit = (n: ts.Node): void => {
        if (ts.isObjectLiteralExpression(n)) {
            const method = propertyInitializer(rest, n, 'method');
            const path = propertyInitializer(rest, n, 'path');
            const handler = propertyInitializer(rest, n, 'handler');
            if (method?.getText(rest) === "'GET'" && path?.getText(rest) === '`${metaPath}/:type`' && handler) {
                derived.found = true;
                readsUnder(rest, handler, derived);
            }
        }
        ts.forEachChild(n, visit);
    };
    visit(rest);
    const chain = parse(SHARED_CHAIN_SOURCE);
    for (const s of chain.statements) {
        if (ts.isFunctionDeclaration(s) && s.name && ['createMetaListAnswer', 'metaRequestLocale', 'translateMetaList', 'metaListNames'].includes(s.name.text)) {
            readsUnder(chain, s, derived);
        }
    }
    return derived;
}

describe('[#20320] the census axes cover every read of RestServer\'s list handler and the shared chain', () => {
    const derived = deriveListReads();

    it('the handler is found where the census looks for it', () => {
        expect(derived.found, `GET \${metaPath}/:type in ${META_COLLECTION_ROUTES_SOURCE}`).toBe(true);
    });

    it('every query parameter read is a census cell', () => {
        const missing = [...derived.params].filter((p) => !PARAM_AXIS.has(p)).sort();
        expect(missing, 'a list read of a parameter this census never sends: add a probe that moves its answer').toEqual([]);
    });

    it('[#29236] the list\'s closed query set is exactly what it reads — no name refused that it reads, none admitted that it ignores', () => {
        expect([...META_LIST_QUERY_PARAMS].sort()).toEqual([...derived.params].sort());
    });

    it('every type a projection keys on, and every translatable type, is a census cell', () => {
        // [#39708] …and every type whose `?object=` filter is ruled by table, not by a literal.
        const wanted = new Set([
            ...derived.types, ...TRANSLATABLE_METADATA_TYPES,
            ...Object.keys(META_LIST_OBJECT_BINDINGS), ...Object.keys(META_LIST_OBJECT_STATEMENTS),
            ...META_LIST_OBJECT_FILTER_UNRULED,
        ]);
        const missing = [...wanted].filter((t) => !TYPE_AXIS.has(t)).sort();
        expect(missing, 'a type the list chain treats specially that this census never lists: add a type cell (and fixtures)').toEqual([]);
    });
});

// ── Row A: the list projections, every type × parameter × caller ──────────────

describe('[#20320] row A: the dispatcher lists what RestServer lists — every type × query parameter × caller', () => {
    for (const type of TYPE_CELLS) {
        for (const probe of PARAM_PROBES) {
            it(`GET /meta/${type} ${probe.label}`, async () => {
                const mismatches: unknown[] = [];
                for (const who of LIST_CALLERS) {
                    const dispatcher = await censusPair(who).dispatcher.read(`/meta/${type}`, probe.query, probe.headers);
                    const rest = await censusPair(who).rest.read(`/meta/${type}`, probe.query, probe.headers);
                    const same = dispatcher.status === rest.status
                        && dispatcher.code === rest.code
                        && JSON.stringify(dispatcher.items) === JSON.stringify(rest.items)
                        && (rest.status !== 200 || dispatcher.vary === rest.vary)
                        && dispatcher.cacheControl === rest.cacheControl;
                    if (!same) {
                        mismatches.push({
                            who,
                            dispatcher: { ...brief(dispatcher), vary: dispatcher.vary, cacheControl: dispatcher.cacheControl },
                            rest: { ...brief(rest), vary: rest.vary, cacheControl: rest.cacheControl },
                        });
                    }
                }
                expect(mismatches).toEqual([]);
            });
        }
    }
});

/**
 * [#39708] Every `/meta/:type` spelling the list is read under
 * (`META_URL_TO_SINGULAR`) answers `?object=` and `?id=` as its canonical type,
 * on both transports. Each transport folds the segment with the
 * manifest-collection map alone, so the snake_case plurals (`sharing_rules`,
 * `fields`, `translations`, …) reach the shared decisions unfolded; the
 * decisions fold them through the URL-spelling contract themselves.
 */
describe('[#39708] every list spelling answers ?object= and ?id= as its canonical type, on both transports', () => {
    const PROBES: ReadonlyArray<Record<string, string>> = [
        { object: 'lead' }, { object: 'nope' }, { object: '' }, { 'object[]': 'lead' }, { id: 'x' },
    ];
    const across = (a: Answer) => JSON.stringify({ status: a.status, code: a.code, items: a.items });
    const within = (a: Answer) => JSON.stringify({ status: a.status, code: a.code, items: a.items, message: a.body?.error?.message ?? a.body?.message });
    for (const [spelling, type] of Object.entries(META_URL_TO_SINGULAR)) {
        it(`GET /meta/${spelling} answers as GET /meta/${type}`, async () => {
            const { dispatcher, rest } = censusPair('platform-admin');
            const mismatches: unknown[] = [];
            for (const query of PROBES) {
                const d = { spelled: await dispatcher.read(`/meta/${spelling}`, query), canonical: await dispatcher.read(`/meta/${type}`, query) };
                const r = { spelled: await rest.read(`/meta/${spelling}`, query), canonical: await rest.read(`/meta/${type}`, query) };
                if (within(d.spelled) !== within(d.canonical) || within(r.spelled) !== within(r.canonical) || across(d.spelled) !== across(r.spelled)) {
                    mismatches.push({ query, dispatcher: { spelled: brief(d.spelled), canonical: brief(d.canonical) }, rest: { spelled: brief(r.spelled), canonical: brief(r.canonical) } });
                }
            }
            expect(mismatches).toEqual([]);
        });
    }

    it('the reference moves: a snake_case plural narrows, refuses or stays unchanged as its type does', async () => {
        for (const transport of ['dispatcher', 'rest'] as const) {
            const { read } = censusPair('platform-admin')[transport];
            expect(names((await read('/meta/sharing_rules', { object: 'lead' })).items), transport).toEqual(['share_leads']);
            expect(names((await read('/meta/object_extensions', { object: 'case' })).items), transport).toEqual(['case_ext']);
            expect(names((await read('/meta/ai_contexts', { object: 'lead' })).items), transport).toEqual(['lead_brief']);
            expect(names((await read('/meta/fields', { object: 'lead' })).items), transport).toEqual(['lead.score', 'rating']);
            expect(names((await read('/meta/translations', { object: 'lead' })).items), transport).toEqual(['crm_zh']);
            for (const [path, query] of [['/meta/email_templates', { object: 'lead' }], ['/meta/sharing_rules', { id: 'share_leads' }], ['/meta/seeds', { object: '' }]] as const) {
                const refused = await read(path, query);
                expect({ status: refused.status, code: refused.code, items: refused.items }, `${transport} ${path}`).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
            }
        }
    });
});

describe('[#20320] row A: the reference moves — each probe changes RestServer\'s answer for the type it targets', () => {
    it('?id= narrows the app list; ?object= switches views; the doc slim, locale and translation all move', async () => {
        const { read } = bootRest('holder');
        expect(names((await read('/meta/app', { id: 'crm' })).items)).toEqual(['crm']);
        expect((await read('/meta/app', { id: 'nope' })).items).toEqual([]);
        const blank = await read('/meta/app', { id: '' });
        expect({ status: blank.status, code: blank.code, items: blank.items }).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        const bracketed = await read('/meta/app', { 'id[]': 'crm' });
        expect({ status: bracketed.status, code: bracketed.code, items: bracketed.items }).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        expect(names((await read('/meta/view', { object: 'lead' })).items)).toEqual(['lead_mine', 'lead_all']);
        expect((await read('/meta/views', { object: 'nope' })).items).toEqual([]);
        const blankObject = await read('/meta/views', { object: '' });
        expect({ status: blankObject.status, code: blankObject.code, items: blankObject.items }).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        const bracketedObject = await read('/meta/view', { 'object[]': 'lead' });
        expect({ status: bracketedObject.status, code: bracketedObject.code, items: bracketedObject.items }).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        // [#29236] `?names=` narrows every type's list; an unknown name is absent; empty is 400.
        expect(names((await read('/meta/app', { names: 'helpdesk,crm' })).items)).toEqual(['crm', 'helpdesk']);
        expect(names((await read('/meta/objects', { names: 'invoice' })).items)).toEqual(['invoice']);
        expect((await read('/meta/view', { names: 'nope' })).items).toEqual([]);
        const blankNames = await read('/meta/view', { names: '' });
        expect({ status: blankNames.status, code: blankNames.code, items: blankNames.items }).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        const undeclared = await read('/meta/view', { name: 'lead_all' });
        expect({ status: undeclared.status, code: undeclared.code, items: undeclared.items }).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        const bracketedPackage = await read('/meta/view', { 'package[]': 'crm' });
        expect({ status: bracketedPackage.status, code: bracketedPackage.code, items: bracketedPackage.items }).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        const docs = await read('/meta/docs');
        expect(text(docs)).not.toContain('Welcome aboard.');
        expect(text(await read('/meta/docs', { include: 'content' }))).toContain(DOC_SECRET);
        const zh = await read('/meta/doc', { locale: 'zh-CN' });
        expect(zh.items?.find((d: any) => d.name === 'crm_intro')?.label).toBe('入门');
        expect(text(zh)).not.toContain('"translations"');
        const apps = await read('/meta/apps', {}, { 'accept-language': 'zh-CN' });
        expect(apps.items?.find((a: any) => a.name === 'crm')?.label).toBe('客户管理');
        expect(names((await read('/meta/api')).items)).toEqual(['crm_served']);
        expect(names((await read('/meta/apis')).items)).toEqual(['crm_served']);
        // [#25333] `?include=grants` describes each position; without it the list is untouched.
        const described = (await read('/meta/position', { include: 'grants' })).items;
        expect(described?.map((p: any) => [p.name, p._holderCount, p._grantedPermissionSets])).toEqual([
            ['sales_rep', 2, [{ name: 'crm_sales_user', via: 'definition' }]],
            ['sales_manager', 1, [{ name: 'forecasting', via: 'definition' }]],
        ]);
        expect(text(await read('/meta/positions'))).not.toContain('_holderCount');
        expect((await bootRest('non-holder').read('/meta/position', { include: 'grants' })).items?.[0]?._holderCount).toBeNull();
        // [#41280] `?include=usage` describes each permission set; without it the list is untouched.
        const used = (await read('/meta/permission', { include: 'usage' })).items;
        expect(used?.map((p: any) => [p.name, p._usedByPositions, p._holderCount, p._directHolderCount])).toEqual([
            ['crm_sales_user', ['sales_rep'], 2, 0],
        ]);
        expect(text(await read('/meta/permission'))).not.toContain('_usedByPositions');
        expect((await bootRest('non-holder').read('/meta/permission', { include: 'usage' })).items?.[0]?._holderCount).toBeNull();
        // [#25652] The security catalog is translated like every other translatable type.
        const zhPositions = await read('/meta/positions', {}, { 'accept-language': 'zh-CN' });
        expect(zhPositions.items?.find((p: any) => p.name === 'sales_rep')?.label).toBe('销售代表');
        const zhSets = await read('/meta/permission', {}, { 'accept-language': 'zh-CN' });
        expect(zhSets.items?.find((p: any) => p.name === 'crm_sales_user')?.label).toBe('销售用户');
        // [#25788] So is a report — the list the console's report index reads.
        const zhReports = await read('/meta/reports', {}, { 'accept-language': 'zh-CN' });
        expect(zhReports.items?.find((r: any) => r.name === 'opps_by_stage')?.label).toBe('各阶段商机');
        // [#26690] So is a doc book — the list the console's docs sidebar is built from.
        const zhBooks = await read('/meta/books', {}, { 'accept-language': 'zh-CN' });
        const zhHelp = zhBooks.items?.find((b: any) => b.name === 'help_center');
        expect([zhHelp?.label, zhHelp?.groups?.map((g: any) => g.label)]).toEqual(['帮助中心', ['开始']]);
        const enHelp = (await read('/meta/book', {}, { 'accept-language': 'en-US' })).items?.find((b: any) => b.name === 'help_center');
        expect([enHelp?.label, enHelp?.groups?.map((g: any) => g.label)]).toEqual(['Help Centre', ['Start']]);
        // So is a named import mapping — the list the import wizard's saved-mapping selector reads.
        const zhMappings = await read('/meta/mappings', {}, { 'accept-language': 'zh-CN' });
        expect(zhMappings.items?.find((m: any) => m.name === 'lead_feed')?.label).toBe('线索导入');
        const enMappings = await read('/meta/mapping', {}, { 'accept-language': 'en-US' });
        expect(enMappings.items?.find((m: any) => m.name === 'lead_feed')?.label).toBe('Lead feed');
        // [#37086] So is a form (ADR-0159).
        const zhForms = await read('/meta/forms', {}, { 'accept-language': 'zh-CN' });
        expect(zhForms.items?.find((f: any) => f.name === 'lead.web_intake')?.label).toBe('网页登记');
        // [#39708] `?object=` narrows every type whose items bind one object,
        // by its own key; it is refused where the items reach no object (and
        // on the object list), and `?id=` on every shipped type but `app`; an
        // unruled type, and a type the platform does not ship, answer as before.
        // [#40386] The hook, flow, api, app, permission, translation and
        // analytics_cube lists narrow by the objects each item states in its
        // own keys (a `'*'` hook is every object's; a statement-base cube is none's).
        expect(names((await read('/meta/sharing_rule', { object: 'lead' })).items)).toEqual(['share_leads']);
        expect(names((await read('/meta/tool', { object: 'lead' })).items)).toEqual(['lead_lookup']);
        expect(names((await read('/meta/object_extension', { object: 'case' })).items)).toEqual(['case_ext']);
        expect(names((await read('/meta/mappings', { object: 'lead' })).items)).toEqual(['lead_feed']);
        expect((await read('/meta/action', { object: 'lead' })).items).toEqual([]);
        for (const [path, query] of [['/meta/docs', { object: 'lead' }], ['/meta/objects', { object: 'invoice' }], ['/meta/view', { id: 'lead_all' }]] as const) {
            const refused = await read(path, query);
            expect({ status: refused.status, code: refused.code, items: refused.items }, path).toEqual({ status: 400, code: 'VALIDATION_ERROR', items: undefined });
        }
        expect(names((await read('/meta/hook', { object: 'lead' })).items)).toEqual(['on_lead', 'on_all']);
        expect(names((await read('/meta/jobs', { object: 'lead' })).items)).toEqual(['lead_pull', 'sweep']);
        expect(names((await read('/meta/field', { object: 'lead' })).items)).toEqual(['lead.score', 'rating']);
        expect(names((await read('/meta/skill', { object: 'lead' })).items)).toEqual(['lead_skill']);
        expect(names((await read('/meta/agent', { object: 'lead' })).items)).toEqual(['helper']);
        expect(names((await read('/meta/analytics_cube', { object: 'lead' })).items)).toEqual(['lead_cube']);
        expect(names((await read('/meta/queues', { object: 'lead' })).items)).toEqual(['intake']);
        expect(names((await read('/meta/position_extensions', { object: 'lead' })).items)).toEqual(['sales_rep']);
        expect(names((await read('/meta/apps', { object: 'lead' })).items)).toEqual(['crm']);
    });
});

// ── Row B: the `public` audience, anonymously ─────────────────────────────────

describe('[#20320] row B: an anonymous read of a public book or doc is served on both transports', () => {
    for (const path of ['/meta/book', '/meta/books', '/meta/doc', '/meta/docs']) {
        it(`GET ${path}: the public items, and only those`, async () => {
            const dispatcher = await bootDispatcher('anonymous').read(path);
            const rest = await bootRest('anonymous').read(path);
            expect({ status: rest.status, items: names(rest.items) }).toEqual({
                status: 200, items: path.includes('book') ? ['public_guide'] : ['public_faq'],
            });
            expect({ status: dispatcher.status, code: dispatcher.code }).toEqual({ status: rest.status, code: rest.code });
            expect(dispatcher.items).toEqual(rest.items);
            expect(text(dispatcher)).not.toContain(DOC_SECRET);
        });
    }

    for (const [path, status] of [
        ['/meta/book/public_guide', 200],
        ['/meta/books/public_guide', 200],
        ['/meta/doc/public_faq', 200],
        ['/meta/docs/public_faq', 200],
        // Reachability is not authorization: the §6.7 gate still refuses these.
        ['/meta/book/help_center', 401],
        ['/meta/doc/crm_admin_runbook', 401],
    ] as const) {
        it(`GET ${path}: ${status} on both`, async () => {
            const dispatcher = await bootDispatcher('anonymous', { withI18n: false }).read(path);
            const rest = await bootRest('anonymous', { withI18n: false }).read(path);
            expect({ status: rest.status, code: rest.status === 200 ? undefined : rest.code })
                .toEqual({ status, code: status === 200 ? undefined : 'UNAUTHENTICATED' });
            expect({ status: dispatcher.status, code: dispatcher.code }).toEqual({ status: rest.status, code: rest.code });
            // The document served: its identity, label and body. (The item read's
            // doc LOCALE collapse — the rest of the answer — is pinned by the
            // [#20408] item census below, every caller × query parameter.)
            const served = (a: Answer) => a.item && { name: a.item.name, label: a.item.label, content: a.item.content };
            if (status === 200) expect(served(dispatcher)).toEqual(served(rest));
            expect(text(dispatcher)).not.toContain(DOC_SECRET);
        });
    }

    it('control: every other type keeps the anonymous deny on both transports, before any read', async () => {
        for (const path of ['/meta/object', '/meta/objects', '/meta/app', '/meta/view', '/meta/object/invoice', '/meta/app/crm']) {
            const { read, protocol } = bootDispatcher('anonymous');
            const dispatcher = await read(path);
            const rest = await bootRest('anonymous').read(path);
            expect({ status: rest.status, code: rest.code }, path).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
            expect({ status: dispatcher.status, code: dispatcher.code }, path).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
            expect(protocol.getMetaItems, path).not.toHaveBeenCalled();
            expect(protocol.getMetaItem, path).not.toHaveBeenCalled();
        }
    });

    it('control: the exemption reaches only the dispatcher\'s own list, item and book-tree reads — /published and an unrouted book path stay 401', async () => {
        // [#20408] `/meta/book/:name/tree` is a route here now, and exempt as on
        // `RestServer` (its census is below); the plural spelling is no route on
        // either transport, so it keeps the deny.
        for (const path of ['/meta/book/public_guide/published', '/meta/books/public_guide/tree', '/meta/doc/public_faq/published']) {
            const { read, protocol } = bootDispatcher('anonymous');
            const res = await read(path);
            expect({ status: res.status, code: res.code }, path).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
            expect(protocol.getMetaItem, path).not.toHaveBeenCalled();
        }
    });
});

// ── The `?state=draft` row, on the item read ──────────────────────────────────

describe('[#20320] the ?state=draft row: the dispatcher\'s item read answers what RestServer\'s answers', () => {
    const CELLS = [
        // The pending draft: whole for the author, pruned for the builder.
        '/meta/app/crm',
        '/meta/apps/crm',
        // A draft-only app: the draft for both admitted callers.
        '/meta/app/beacon',
        // Nothing pending: `404 NO_DRAFT` for both admitted callers.
        '/meta/app/helpdesk',
        // An object's pending draft (the object branch).
        '/meta/object/invoice',
    ];

    for (const path of CELLS) {
        for (const who of ['builder', 'author'] as const) {
            it(`GET ${path}?state=draft × ${who}`, async () => {
                const dispatcher = await bootDispatcher(who, { withI18n: false }).read(path, { state: 'draft' });
                const rest = await bootRest(who, { withI18n: false }).read(path, { state: 'draft' });
                expect({ status: dispatcher.status, code: dispatcher.code }).toEqual({ status: rest.status, code: rest.code });
                expect(dispatcher.item).toEqual(rest.item);
            });
        }
    }

    it('the reference: whole for the author, pruned per caller for the builder, NO_DRAFT where nothing is pending', async () => {
        const nav = (a: Answer) => (a.item?.navigation ?? []).map((e: any) => e.id);
        const author = await bootRest('author', { withI18n: false }).read('/meta/app/crm', { state: 'draft' });
        const builder = await bootRest('builder', { withI18n: false }).read('/meta/app/crm', { state: 'draft' });
        expect(author.item?.label).toBe('CRM (draft)');
        expect(nav(author)).toEqual(['nav_leads', 'nav_finance_ledger', 'nav_admin_runbook', 'nav_org_directory', 'nav_finance_forecast']);
        expect(builder.item?.label).toBe('CRM (draft)');
        // Per caller only: the finance entries and the gated doc go; the service-bound entry stays (a stored version).
        expect(nav(builder)).toEqual(['nav_leads', 'nav_org_directory']);
        const none = await bootRest('builder', { withI18n: false }).read('/meta/app/helpdesk', { state: 'draft' });
        expect({ status: none.status, code: none.code }).toEqual({ status: 404, code: 'NO_DRAFT' });
    });

    for (const path of ['/meta/app/crm', '/meta/app/beacon', '/meta/app/helpdesk', '/meta/object/invoice']) {
        it(`a caller the draft doors do not admit is answered the plain read, byte for byte, on each transport: GET ${path}?state=draft × non-holder`, async () => {
            for (const boot of [bootDispatcher, bootRest]) {
                const { read, protocol } = boot('non-holder', { withI18n: false });
                const plain = await read(path);
                const res = await read(path, { state: 'draft' });
                expect({ status: res.status, body: res.body }).toEqual({ status: plain.status, body: plain.body });
                expect(text(res)).not.toContain('(draft)');
                expect(protocol.getMetaItem.mock.calls.map(([r]: any[]) => r).filter((r: any) => r?.state === 'draft')).toEqual([]);
            }
        });
    }
});

// ── [#20408] The item read, the book-tree route, and the cache posture ────────
//
// #20320 closed the LIST. The item read and the route beside it had the same two
// transports and the same split, measured on this file's fixtures before the
// fix: the dispatcher's item read did not translate, did not collapse a doc to
// the request's locale, served no `sortability` beside an object schema, read
// `?preview=` case-sensitively and ignored `?preview=draft` on the object
// branch; the list compared `?preview=` case-sensitively and served an empty
// collection for a segment that names no type; `GET /meta/book/:name/tree`
// was no route at all; and an object schema served under an UNDETERMINED field
// visibility (ADR-0106 D6 tier 2) went out with no `Cache-Control`, where
// `RestServer` answers `private, no-store`. Each is now a census cell, and each
// census is derived from `RestServer`'s handler like the list's above.

const ITEM_PROBES: ReadonlyArray<{ label: string; param?: string; query: Record<string, string>; headers?: Record<string, string> }> = [
    { label: '(none)', query: {} },
    { label: '?state=draft', param: 'state', query: { state: 'draft' } },
    { label: '?state=DRAFT', param: 'state', query: { state: 'DRAFT' } },
    { label: '?preview=draft', param: 'preview', query: { preview: 'draft' } },
    { label: '?preview=DRAFT', param: 'preview', query: { preview: 'DRAFT' } },
    { label: '?package=crm', param: 'package', query: { package: 'crm' } },
    // A BRACKETED `package` key: an unknown name to the item read's closed set.
    { label: '?package[]=crm', param: 'package', query: { 'package[]': 'crm' } },
    { label: '?locale=zh-CN', param: 'locale', query: { locale: 'zh-CN' } },
    { label: 'Accept-Language: zh-CN', query: {}, headers: { 'accept-language': 'zh-CN' } },
    // [#20478] The layered view's deprecated spelling — any non-empty value —
    // and the empty value, which is the plain read on both transports.
    { label: '?layers=true', param: 'layers', query: { layers: 'true' } },
    { label: '?layers=', param: 'layers', query: { layers: '' } },
    // [#23072] The bundle member selector: forwarded to the protocol by both
    // transports (the dispatcher dropped it), which refuses it on every type
    // here — none is a bundle — and refused beside the layered flag before any
    // read, by the one decision both ask (`metaItemQueryRefusal`).
    { label: '?member=zh-CN', param: 'member', query: { member: 'zh-CN' } },
    { label: '?layers=true&member=zh-CN', param: 'member', query: { layers: 'true', member: 'zh-CN' } },
];
const ITEM_PARAM_AXIS = new Set(ITEM_PROBES.map((p) => p.param).filter((p): p is string => !!p));

/** One cell per type the item read keys on (both spellings where a gate folds), per translatable type, plus absences and refusals. */
const ITEM_CELLS: readonly string[] = [
    '/meta/app/crm', '/meta/apps/crm',
    // `requiredPermissions` the non-holder lacks → 403; unpublished → absent to a non-builder.
    '/meta/app/payroll', '/meta/app/launchpad',
    // A draft-only app, an app with no draft, and a name with nothing behind it.
    '/meta/app/beacon', '/meta/app/helpdesk', '/meta/app/no_such_app',
    '/meta/view/lead_all', '/meta/views/lead_all',
    '/meta/doc/crm_intro', '/meta/docs/crm_intro', '/meta/doc/crm_admin_runbook', '/meta/doc/public_faq',
    '/meta/book/admin_guide', '/meta/books/help_center', '/meta/book/public_guide',
    '/meta/object/invoice', '/meta/objects/invoice',
    '/meta/dashboard/ops', '/meta/dashboards/ops',
    '/meta/page/home', '/meta/action/close_case', '/meta/dataset/pipeline', '/meta/picklist/industry', '/meta/flow/on_lead', '/meta/api/crm_served',
    '/meta/position/sales_rep', '/meta/permission/crm_sales_user', '/meta/report/opps_by_stage',
    '/meta/queue/intake', '/meta/queues/intake',
    '/meta/capability/crm.export', '/meta/capabilities/crm.export',
    '/meta/sharing_rule/share_leads',
    '/meta/mapping/lead_feed', '/meta/mappings/lead_feed',
    '/meta/knowledge_source/lead_notes', '/meta/knowledge_sources/lead_notes',
    '/meta/form/lead.web_intake', '/meta/forms/lead.web_intake',
    // [#40942] Served without its `instructions` to a caller holding neither
    // `manage_metadata` nor `studio.access`.
    '/meta/skill/lead_skill', '/meta/skills/lead_skill',
    // Served without the source of its handler to the same callers.
    '/meta/hook/on_case', '/meta/hooks/on_case', '/meta/job/sweep', '/meta/jobs/sweep',
    // [#42472] Served without the names of the extended object the caller
    // cannot read (ADR-0106 D1).
    '/meta/object_extension/invoice_ext', '/meta/object_extensions/invoice_ext',
    // A package: refused to a caller `/packages` refuses, one answer for the rest.
    '/meta/package/com.example.crm',
];
const ITEM_TYPE_AXIS = new Set(ITEM_CELLS.map((c) => singular(c.split('/')[2])));
const ITEM_CALLERS = ['holder', 'non-holder', 'builder', 'author'] as const satisfies readonly CallerName[];

/** `GET /meta/book/:name/tree` — every declared book, the implicit per-package book, and a name nothing claims. */
const TREE_CELLS: readonly string[] = ['admin_guide', 'help_center', 'public_guide', 'crm', 'no_such_book'];
const TREE_PROBES: ReadonlyArray<{ label: string; param?: string; query: Record<string, string>; headers?: Record<string, string> }> = [
    { label: '(none)', query: {} },
    { label: '?package=crm', param: 'package', query: { package: 'crm' } },
    // A BRACKETED `package` key is refused at the tree's arity step.
    { label: '?package[]=crm', param: 'package', query: { 'package[]': 'crm' } },
    { label: '?locale=zh-CN', param: 'locale', query: { locale: 'zh-CN' } },
    { label: 'Accept-Language: zh-CN', query: {}, headers: { 'accept-language': 'zh-CN' } },
];
const TREE_PARAM_AXIS = new Set(TREE_PROBES.map((p) => p.param).filter((p): p is string => !!p));
const TREE_CALLERS = ['holder', 'non-holder', 'builder', 'anonymous'] as const satisfies readonly CallerName[];

/**
 * [#20478] `GET /meta/:type/:name/layers` — the layered view's own route: one
 * probe per parameter it reads, and the locale a control (the view is not
 * translated, so `Accept-Language` must move nothing on either transport).
 */
const LAYERS_PROBES: ReadonlyArray<{ label: string; param?: string; query: Record<string, string>; headers?: Record<string, string> }> = [
    { label: '(none)', query: {} },
    { label: '?package=crm', param: 'package', query: { package: 'crm' } },
    // A BRACKETED `package` key: an unknown name to the layered view's closed set.
    { label: '?package[]=crm', param: 'package', query: { 'package[]': 'crm' } },
    { label: 'Accept-Language: zh-CN', query: {}, headers: { 'accept-language': 'zh-CN' } },
];
const LAYERS_PARAM_AXIS = new Set(LAYERS_PROBES.map((p) => p.param).filter((p): p is string => !!p));

/** The item and tree answers compared whole: the envelope (or tree) served, and the headers either transport sets. */
const served = (a: Answer, transport: 'dispatcher' | 'rest'): unknown =>
    (a.status === 200 ? (transport === 'dispatcher' ? a.body?.data : a.body) : undefined);
const sameAnswer = (dispatcher: Answer, rest: Answer): boolean =>
    dispatcher.status === rest.status
    && dispatcher.code === rest.code
    && JSON.stringify(served(dispatcher, 'dispatcher')) === JSON.stringify(served(rest, 'rest'))
    && (rest.status !== 200 || dispatcher.vary === rest.vary)
    && dispatcher.cacheControl === rest.cacheControl
    // [#20478] On EVERY answer of the deprecated flag, refusals included.
    && dispatcher.deprecation === rest.deprecation
    && dispatcher.link === rest.link;
const headersOf = (a: Answer) => ({ vary: a.vary, cacheControl: a.cacheControl, deprecation: a.deprecation, link: a.link });
const mismatchOf = (who: string, dispatcher: Answer, rest: Answer) => ({
    who,
    dispatcher: { status: dispatcher.status, code: dispatcher.code, ...headersOf(dispatcher), body: JSON.stringify(served(dispatcher, 'dispatcher'))?.slice(0, 400) },
    rest: { status: rest.status, code: rest.code, ...headersOf(rest), body: JSON.stringify(served(rest, 'rest'))?.slice(0, 400) },
});

/**
 * The shared functions `RestServer`'s item and tree handlers hand their answer
 * to — read as part of the handler, so a parameter or a type the SHARED step
 * starts reading is a derived cell too. A name absent from the module derives
 * nothing (the handler's own reads still do).
 */
const SHARED_ITEM_FUNCTIONS = [
    'createMetaItemAnswer', 'createMetaItemReadGate', 'metaRequestLocale', 'translateMetaDocument', 'translateMetaEnvelope',
    // [#20478] The `?layers=` flag's parse, and the layered answer it serves.
    'wantsMetaItemLayers', 'createMetaLayeredAnswer',
];
const SHARED_TREE_FUNCTIONS = ['createMetaBookTreeAnswer', 'resolveDocsAudience', 'metaRequestLocale'];
const SHARED_LAYERS_FUNCTIONS = ['createMetaLayeredAnswer', 'createMetaItemReadGate'];
/** [#20478] `RestServer`'s own helper both layered spellings call — read as part of each handler. */
const LAYERED_METHODS = ['serveMetaItemLayered'];

function deriveRouteReads(routePath: string, sharedFunctions: readonly string[], methods: readonly string[] = []): Derived {
    const derived: Derived = { params: new Set(), types: new Set(), found: false };
    // [#23050 slice 13b] The handler is found in the module, the helper method in the class.
    for (const rest of [parse(META_ITEM_READ_ROUTES_SOURCE), parse(REST_SERVER_SOURCE)]) {
        const visit = (n: ts.Node): void => {
            if (ts.isObjectLiteralExpression(n)) {
                const method = propertyInitializer(rest, n, 'method');
                const path = propertyInitializer(rest, n, 'path');
                const handler = propertyInitializer(rest, n, 'handler');
                if (method?.getText(rest) === "'GET'" && path?.getText(rest) === routePath && handler) {
                    derived.found = true;
                    readsUnder(rest, handler, derived);
                }
            }
            // [#20478] A private helper the handler delegates to reads its own
            // parameters a frame down (`serveMetaItemLayered` reads `?package=`).
            if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && methods.includes(n.name.text)) readsUnder(rest, n, derived);
            ts.forEachChild(n, visit);
        };
        visit(rest);
    }
    const chain = parse(SHARED_CHAIN_SOURCE);
    for (const s of chain.statements) {
        if (ts.isFunctionDeclaration(s) && s.name && sharedFunctions.includes(s.name.text)) readsUnder(chain, s, derived);
    }
    return derived;
}

describe('[#20408] the item and book-tree census axes cover every read of RestServer\'s handlers and the shared steps', () => {
    const item = deriveRouteReads('`${metaPath}/:type/:name`', SHARED_ITEM_FUNCTIONS, LAYERED_METHODS);
    const tree = deriveRouteReads('`${metaPath}/book/:name/tree`', SHARED_TREE_FUNCTIONS);
    const layers = deriveRouteReads('`${metaPath}/:type/:name/layers`', SHARED_LAYERS_FUNCTIONS, LAYERED_METHODS);

    it('every handler is found where the census looks for it', () => {
        expect(item.found, `GET \${metaPath}/:type/:name in ${META_ITEM_READ_ROUTES_SOURCE}`).toBe(true);
        expect(tree.found, `GET \${metaPath}/book/:name/tree in ${META_ITEM_READ_ROUTES_SOURCE}`).toBe(true);
        expect(layers.found, `GET \${metaPath}/:type/:name/layers in ${META_ITEM_READ_ROUTES_SOURCE}`).toBe(true);
    });

    it('every query parameter the item read reads is a census cell — [#20478] `?layers=` included, with no exclusion left', () => {
        const missing = [...item.params].filter((p) => !ITEM_PARAM_AXIS.has(p)).sort();
        expect(missing, 'an item read of a parameter this census never sends: add a probe that moves its answer').toEqual([]);
        // The flag is read, so its probe is not a dead cell.
        expect(item.params.has('layers')).toBe(true);
    });

    it('[#20478] every query parameter the layered route reads is a census cell', () => {
        expect([...layers.params].filter((p) => !LAYERS_PARAM_AXIS.has(p)).sort()).toEqual([]);
        expect(layers.params.has('package')).toBe(true);
    });

    it('every type the item read keys on, and every translatable type, is a census cell', () => {
        const wanted = new Set([...item.types, ...TRANSLATABLE_METADATA_TYPES]);
        expect([...wanted].filter((t) => !ITEM_TYPE_AXIS.has(t)).sort()).toEqual([]);
    });

    it('every query parameter the book tree reads is a census cell', () => {
        expect([...tree.params].filter((p) => !TREE_PARAM_AXIS.has(p)).sort()).toEqual([]);
    });
});

describe('[#20408] the item read: the dispatcher answers what RestServer answers — every cell × query parameter × caller', () => {
    for (const path of ITEM_CELLS) {
        for (const probe of ITEM_PROBES) {
            it(`GET ${path} ${probe.label}`, async () => {
                const mismatches: unknown[] = [];
                for (const who of ITEM_CALLERS) {
                    const dispatcher = await censusPair(who).dispatcher.read(path, probe.query, probe.headers);
                    const rest = await censusPair(who).rest.read(path, probe.query, probe.headers);
                    if (!sameAnswer(dispatcher, rest)) mismatches.push(mismatchOf(who, dispatcher, rest));
                }
                expect(mismatches).toEqual([]);
            });
        }
    }
});

describe('[#20408] the item read: the reference moves — each probe changes RestServer\'s answer for the cell it targets', () => {
    it('translation, the doc locale, sortability, both draft switches in any case, and the object preview all move', async () => {
        const { read } = bootRest('holder');
        expect((await read('/meta/app/crm', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('客户管理');
        expect((await read('/meta/position/sales_rep', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('销售代表');
        expect((await read('/meta/permission/crm_sales_user', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('销售用户');
        expect((await read('/meta/report/opps_by_stage', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('各阶段商机');
        expect((await read('/meta/book/help_center', {}, { 'accept-language': 'zh-CN' })).item?.groups?.[0]?.label).toBe('开始');
        expect((await read('/meta/mapping/lead_feed', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('线索导入');
        expect((await read('/meta/capability/crm.export', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('导出客户数据');
        expect((await read('/meta/sharing_rule/share_leads', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('共享线索');
        expect((await read('/meta/knowledge_source/lead_notes', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('线索备注');
        expect((await read('/meta/form/lead.web_intake', {}, { 'accept-language': 'zh-CN' })).item?.label).toBe('网页登记');
        const zhDoc = await read('/meta/doc/crm_intro', { locale: 'zh-CN' });
        expect(zhDoc.item?.label).toBe('入门');
        expect(text(zhDoc)).not.toContain('"translations"');
        expect(Object.keys((await read('/meta/object/invoice')).body ?? {})).toContain('sortability');
        const builder = bootRest('builder').read;
        expect((await builder('/meta/app/crm', { preview: 'DRAFT' })).item?.label).toBe('CRM (draft)');
        expect((await builder('/meta/app/crm', { state: 'DRAFT' })).item?.label).toBe('CRM (draft)');
        expect((await builder('/meta/object/invoice', { preview: 'draft' })).item?.label).toBe('Invoice (draft)');
    });

    it('[#23072] ?member= reaches the protocol, whose refusal is the answer; beside ?layers= the decision refuses it first', async () => {
        const { read, protocol } = bootRest('holder');
        const member = await read('/meta/view/lead_all', { member: 'zh-CN' });
        expect({ status: member.status, code: member.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(protocol.getMetaItem.mock.calls.at(-1)?.[0]).toMatchObject({ member: 'zh-CN' });
        const calls = protocol.getMetaItem.mock.calls.length;
        const layered = await read('/meta/view/lead_all', { layers: 'true', member: 'zh-CN' });
        expect({ status: layered.status, code: layered.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(text(layered)).toContain('not served by the layered view');
        expect(protocol.getMetaItem.mock.calls.length).toBe(calls);
        expect(protocol.getMetaItemLayered).not.toHaveBeenCalled();
    });

    it('[#40942] a skill\'s instructions: withheld from a member and a holder, served to a builder and an author', async () => {
        for (const path of ['/meta/skill/lead_skill', '/meta/skills/lead_skill']) {
            for (const who of ['holder', 'non-holder'] as const) {
                const answer = await bootRest(who).read(path);
                expect(answer.item?.name, `${who} ${path}`).toBe('lead_skill');
                expect(answer.item, `${who} ${path}`).not.toHaveProperty('instructions');
            }
            for (const who of ['builder', 'author'] as const) {
                expect((await bootRest(who).read(path)).item?.instructions, `${who} ${path}`).toBe(SKILL_SECRET);
            }
        }
    });

    it('[#46075] handler source: served to a builder and an author, to nobody else, on both transports, list and item', async () => {
        const cells = [
            ['/meta/object/invoice', (answer: Answer) => answer.item?.actions?.[0]],
            ['/meta/objects', (answer: Answer) => answer.items?.find((o: any) => o?.name === 'invoice')?.actions?.[0]],
            ['/meta/object/invoice/layers', (answer: Answer) => answer.body?.effective?.actions?.[0] ?? answer.body?.data?.effective?.actions?.[0]],
            ['/meta/action/close_case', (answer: Answer) => answer.item],
            ['/meta/actions', (answer: Answer) => answer.items?.find((a: any) => a?.name === 'close_case')],
        ] as const;
        for (const [path, actionOf] of cells) {
            for (const boot of [bootRest, bootDispatcher]) {
                const transport = boot === bootRest ? 'rest' : 'dispatcher';
                for (const who of ['holder', 'non-holder'] as const) {
                    const answer = await boot(who).read(path);
                    // Served: the action is there, with the rest of its body …
                    expect(actionOf(answer)?.body, `${transport} ${who} ${path}`).toEqual({ language: 'js', capabilities: [] });
                    // … and its code is nowhere in the answer.
                    expect(text(answer), `${transport} ${who} ${path}`).not.toContain('"source"');
                }
                for (const who of ['builder', 'author'] as const) {
                    expect(actionOf(await boot(who).read(path))?.body?.source, `${transport} ${who} ${path}`).toBe(HANDLER_SOURCE);
                }
            }
        }
    });

    it('handler source of a hook and of a job: served to a builder and an author, to nobody else, on both transports, list and item', async () => {
        const layered = (answer: Answer) => answer.body?.effective ?? answer.body?.data?.effective;
        const cells = [
            ['/meta/hook/on_case', (answer: Answer) => answer.item],
            ['/meta/hooks', (answer: Answer) => answer.items?.find((h: any) => h?.name === 'on_case')],
            ['/meta/hook/on_case/layers', layered],
            ['/meta/job/sweep', (answer: Answer) => answer.item],
            ['/meta/jobs', (answer: Answer) => answer.items?.find((j: any) => j?.name === 'sweep')],
            ['/meta/job/sweep/layers', layered],
        ] as const;
        for (const [path, itemOf] of cells) {
            for (const boot of [bootRest, bootDispatcher]) {
                const transport = boot === bootRest ? 'rest' : 'dispatcher';
                for (const who of ['holder', 'non-holder'] as const) {
                    const answer = await boot(who).read(path);
                    // Served: the item is there, with the rest of its body …
                    expect(itemOf(answer)?.body, `${transport} ${who} ${path}`).toEqual({ language: 'js', capabilities: [] });
                    // … and its code is nowhere in the answer.
                    expect(text(answer), `${transport} ${who} ${path}`).not.toContain('"source"');
                }
                for (const who of ['builder', 'author'] as const) {
                    expect(itemOf(await boot(who).read(path))?.body?.source, `${transport} ${who} ${path}`).toBe(HANDLER_SOURCE);
                }
            }
        }
    });

    it('[#42472] an object extension: each caller is served the names of the extended object the object document serves it', async () => {
        // The member is withheld `secret_margin`; the holder reads it, and the
        // builder and the author are served both as the object document serves
        // them (the object mask's own exemption, ADR-0106 D4).
        expect(Object.keys((await bootRest('non-holder').read('/meta/object_extension/invoice_ext')).item?.fieldPatches ?? {})).toEqual(['amount']);
        expect(Object.keys((await bootRest('holder').read('/meta/object_extension/invoice_ext')).item?.fieldPatches ?? {})).toEqual(['amount', 'secret_margin']);
        for (const path of ['/meta/object_extension/invoice_ext', '/meta/object_extensions/invoice_ext']) {
            for (const who of ITEM_CALLERS) {
                const { read } = bootRest(who);
                const object = Object.keys((await read('/meta/object/invoice')).item?.fields ?? {});
                expect(Object.keys((await read(path)).item?.fieldPatches ?? {}), `${who} ${path}`).toEqual(object);
            }
        }
    });

    it('the list: ?preview=DRAFT overlays the drafts, and a segment that names no type is refused', async () => {
        expect(names((await bootRest('builder').read('/meta/app', { preview: 'DRAFT' })).items)).toContain('beacon');
        const invented = await bootRest('holder').read('/meta/totally_invented_type');
        expect({ status: invented.status, code: invented.code }).toEqual({ status: 400, code: 'INVALID_REQUEST' });
    });
});

// ── [#20478] The layered view, on both of its spellings ──────────────────────
//
// Measured on this file's fixtures before the fix: every `?layers=true` item
// cell was red (the dispatcher answered the plain read's `{ type, name, item }`,
// with no `Deprecation` and, for the author, the app PRUNED where ruling
// 5856774816 serves it whole), and every `/layers` cell answered a located
// `404 ROUTE_NOT_FOUND`. The item census above carries the flag as a probe;
// the route has its own census here.

describe('[#20478] GET /meta/:type/:name/layers: the dispatcher serves the route RestServer serves — every cell × query parameter × caller', () => {
    for (const path of ITEM_CELLS) {
        for (const probe of LAYERS_PROBES) {
            it(`GET ${path}/layers ${probe.label}`, async () => {
                const mismatches: unknown[] = [];
                for (const who of ITEM_CALLERS) {
                    const dispatcher = await censusPair(who).dispatcher.read(`${path}/layers`, probe.query, probe.headers);
                    const rest = await censusPair(who).rest.read(`${path}/layers`, probe.query, probe.headers);
                    if (!sameAnswer(dispatcher, rest)) mismatches.push(mismatchOf(who, dispatcher, rest));
                }
                expect(mismatches).toEqual([]);
            });
        }
    }
});

describe('[#20478] the layered view: the reference moves — each spelling and probe changes RestServer\'s answer', () => {
    const nav = (doc: any): string[] => (doc?.navigation ?? []).map((e: any) => e.id);
    const layerNav = (a: Answer) => ({ code: nav(a.body?.code), overlay: nav(a.body?.overlay), effective: nav(a.body?.effective) });
    const WHOLE = ['nav_leads', 'nav_finance_ledger', 'nav_admin_runbook', 'nav_org_directory'];
    const PRUNED = ['nav_leads', 'nav_org_directory'];

    it('?layers=true answers the three layers, not the plain read, under Deprecation and a Link to the successor', async () => {
        const { read } = bootRest('author');
        const flagged = await read('/meta/app/crm', { layers: 'true' });
        expect(Object.keys(flagged.body ?? {})).toEqual(expect.arrayContaining(['code', 'overlay', 'effective']));
        expect(flagged.body?.item).toBeUndefined();
        expect(flagged.body?.effective?.label).toBe('CRM (overlay)');
        expect({ deprecation: flagged.deprecation, link: flagged.link })
            .toEqual({ deprecation: 'true', link: '</api/v1/meta/app/crm/layers>; rel="successor-version"' });
        const plain = await read('/meta/app/crm', { layers: '' });
        expect(plain.body?.item?.label).toBe('CRM');
        expect(plain.deprecation).toBeUndefined();
    });

    it('the route answers the flag\'s body, with no Deprecation', async () => {
        const { read } = bootRest('author');
        const route = await read('/meta/app/crm/layers');
        const flagged = await read('/meta/app/crm', { layers: 'true' });
        expect(route.body).toEqual(flagged.body);
        expect({ deprecation: route.deprecation, link: route.link }).toEqual({ deprecation: undefined, link: undefined });
    });

    it('ruling 5856774816: every layer whole for the author, pruned per caller for everyone else — the plain read prunes the author too', async () => {
        const author = await bootRest('author').read('/meta/app/crm/layers');
        expect(layerNav(author)).toEqual({ code: WHOLE, overlay: [...WHOLE, 'nav_finance_reports'], effective: [...WHOLE, 'nav_finance_reports'] });
        const member = await bootRest('non-holder').read('/meta/app/crm/layers');
        expect(layerNav(member)).toEqual({ code: PRUNED, overlay: PRUNED, effective: PRUNED });
        // Per caller only: the service-bound entry and widget stay on a stored version.
        expect(nav((await bootRest('author').read('/meta/app/crm')).item)).toEqual(['nav_leads']);
        const ops = await bootRest('holder').read('/meta/dashboard/ops/layers');
        expect((ops.body?.effective?.widgets ?? []).map((w: any) => w.id)).toEqual(['w_open_cases', 'w_org_kpi']);
        expect(((await bootRest('holder').read('/meta/dashboard/ops')).item?.widgets ?? []).map((w: any) => w.id)).toEqual(['w_open_cases']);
    });

    it('a refusal is the plain read\'s, and the flag still carries its Deprecation on it', async () => {
        const payroll = await bootRest('non-holder').read('/meta/app/payroll', { layers: 'true' });
        expect({ status: payroll.status, code: payroll.code, deprecation: payroll.deprecation })
            .toEqual({ status: 403, code: 'PERMISSION_DENIED', deprecation: 'true' });
        const launchpad = await bootRest('non-holder').read('/meta/app/launchpad/layers');
        expect({ status: launchpad.status, code: launchpad.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
    });

    it('?package= scopes the code layer, and the object mask projects every layer', async () => {
        // [#20507] Scoped to a package that ships no `crm`, the code layer is
        // gone and the overlay row still answers for the name.
        const scoped = await bootRest('non-holder').read('/meta/app/crm/layers', { package: 'elsewhere' });
        expect({ status: scoped.status, code: scoped.body?.code, effective: scoped.body?.effective?.label })
            .toEqual({ status: 200, code: null, effective: 'CRM (overlay)' });
        // …and a scope that leaves NO layer behind the name is its absence, the
        // plain read's 404 — never a 200 with every layer null.
        const emptied = await bootRest('non-holder').read('/meta/app/payroll/layers', { package: 'crm' });
        expect({ status: emptied.status, code: emptied.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
        const invoice = await bootRest('non-holder').read('/meta/object/invoice/layers');
        for (const layer of ['code', 'overlay', 'effective']) expect(Object.keys(invoice.body?.[layer]?.fields ?? {}), layer).toEqual(['amount']);
    });
});

describe('[#20478] the layered view: the controls', () => {
    it('an anonymous ?layers=true on a public book reaches its §6.7 gate on both transports; a gated one is refused; /layers keeps the deny', async () => {
        for (const [path, query, status] of [
            ['/meta/book/public_guide', { layers: 'true' }, 200],
            ['/meta/doc/public_faq', { layers: 'true' }, 200],
            ['/meta/doc/crm_admin_runbook', { layers: 'true' }, 401],
            ['/meta/book/public_guide/layers', {}, 401],
        ] as const) {
            const { read, protocol } = bootDispatcher('anonymous');
            const dispatcher = await read(path, query);
            const rest = await bootRest('anonymous').read(path, query);
            expect({ status: rest.status }, path).toEqual({ status });
            expect(sameAnswer(dispatcher, rest) ? [] : [mismatchOf('anonymous', dispatcher, rest)], path).toEqual([]);
            expect(text(dispatcher), path).not.toContain(DOC_SECRET);
            if (path.endsWith('/layers')) expect(protocol.getMetaItemLayered, path).not.toHaveBeenCalled();
        }
    });

    it('a protocol with no layered read: /layers is 501 NOT_IMPLEMENTED and ?layers=true the plain read, on both transports', async () => {
        for (const [path, query] of [['/meta/app/crm/layers', {}], ['/meta/app/crm', { layers: 'true' }]] as const) {
            const dispatcher = await bootDispatcher('author', { withoutLayered: true }).read(path, query);
            const rest = await bootRest('author', { withoutLayered: true }).read(path, query);
            expect(sameAnswer(dispatcher, rest) ? [] : [mismatchOf('author', dispatcher, rest)], path).toEqual([]);
            if (path.endsWith('/layers')) expect({ status: rest.status, code: rest.code }).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });
            else expect({ status: rest.status, label: rest.item?.label, deprecation: rest.deprecation }).toEqual({ status: 200, label: 'CRM', deprecation: undefined });
        }
    });
});

/**
 * [#20507] ADR-0045 §3: "Hidden" means externally unobservable, consistently
 * across every surface. A member asking the layered view for an unpublished app
 * is answered its absence (the gate withholds it); a member asking for a name
 * with nothing behind it used to be answered `200` with every layer `null` —
 * so the two answers told the member which unpublished apps exist. The shared
 * chain (`createMetaLayeredAnswer`) now answers a name with no layer present as
 * the plain read answers it, judged before the gate, once for both spellings
 * and both transports.
 */
describe('[#20507] the layered view: a name with nothing behind it answers what an unpublished app answers — both spellings, both transports', () => {
    const TRANSPORTS = { RestServer: bootRest, dispatcher: bootDispatcher } as const;
    const SPELLINGS: Record<string, (name: string) => [string, Record<string, string>]> = {
        '/layers': (name) => [`/meta/app/${name}/layers`, {}],
        '?layers=true': (name) => [`/meta/app/${name}`, { layers: 'true' }],
    };
    // Everything an answer carries. The flag's `Link` names the caller's OWN
    // request path, so the name is masked out of it: it says nothing about the item.
    const whole = (a: Answer, name: string) => ({
        status: a.status, code: a.code, body: a.body, vary: a.vary, cacheControl: a.cacheControl,
        deprecation: a.deprecation, link: a.link?.replace(name, 'NAME'),
    });
    const nav = (doc: any): string[] => (doc?.navigation ?? []).map((e: any) => e.id);

    for (const [transport, boot] of Object.entries(TRANSPORTS)) {
        for (const [spelling, at] of Object.entries(SPELLINGS)) {
            it(`${spelling} on ${transport}: as a member, an absent name and an unpublished app answer the same status and body`, async () => {
                const unpublished = await boot('non-holder').read(...at('launchpad'));
                const absent = await boot('non-holder').read(...at('no_such_app'));
                expect({ status: unpublished.status, code: unpublished.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
                expect(whole(absent, 'no_such_app')).toEqual(whole(unpublished, 'launchpad'));
            });

            it(`${spelling} on ${transport}: control — a published app is still served to the member, every layer pruned`, async () => {
                const published = await boot('non-holder').read(...at('crm'));
                const layered = served(published, transport === 'dispatcher' ? 'dispatcher' : 'rest') as any;
                expect(published.status).toBe(200);
                for (const layer of ['code', 'overlay', 'effective']) {
                    expect(nav(layered?.[layer]), layer).toEqual(['nav_leads', 'nav_org_directory']);
                }
            });
        }
    }

    it('whoever asks, an absent name is the same 404; an unpublished app is still served to a builder', async () => {
        for (const [transport, boot] of Object.entries(TRANSPORTS)) {
            for (const [spelling, at] of Object.entries(SPELLINGS)) {
                for (const who of ITEM_CALLERS) {
                    const absent = await boot(who).read(...at('no_such_app'));
                    expect({ status: absent.status, code: absent.code }, `${spelling} ${transport} ${who}`)
                        .toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
                }
                // ADR-0045 §3: the builder (`studio.access`) still receives the unpublished app.
                const built = await boot('builder').read(...at('launchpad'));
                expect(built.status, `${spelling} ${transport} builder launchpad`).toBe(200);
            }
        }
    });
});

describe('[#20408] GET /meta/book/:name/tree: the dispatcher serves the route RestServer serves — every book × query parameter × caller', () => {
    for (const book of TREE_CELLS) {
        for (const probe of TREE_PROBES) {
            it(`GET /meta/book/${book}/tree ${probe.label}`, async () => {
                const mismatches: unknown[] = [];
                for (const who of TREE_CALLERS) {
                    const dispatcher = await censusPair(who).dispatcher.read(`/meta/book/${book}/tree`, probe.query, probe.headers);
                    const rest = await censusPair(who).rest.read(`/meta/book/${book}/tree`, probe.query, probe.headers);
                    if (!sameAnswer(dispatcher, rest)) mismatches.push(mismatchOf(who, dispatcher, rest));
                }
                expect(mismatches).toEqual([]);
            });
        }
    }

    it('the reference: the public book is served anonymously, a gated one refused, and the tree narrowed per caller', async () => {
        const anonymous = await bootRest('anonymous').read('/meta/book/public_guide/tree');
        expect(anonymous.status).toBe(200);
        expect(text(anonymous)).toContain('public_faq');
        const gated = await bootRest('anonymous').read('/meta/book/admin_guide/tree');
        expect({ status: gated.status, code: gated.code }).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
        const member = await bootRest('non-holder').read('/meta/book/admin_guide/tree');
        expect({ status: member.status, code: member.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(text(await bootRest('holder').read('/meta/book/admin_guide/tree'))).toContain('crm_admin_runbook');
    });

    it('[#26690] the tree serves the request locale: a zh-CN reader gets the book title and section titles, an en-US reader the authored ones', async () => {
        for (const [transport, boot] of [['rest', bootRest], ['dispatcher', bootDispatcher]] as const) {
            // The authored group only: the synthetic `uncategorized` orphan group is not a book key.
            const authored = (tree: any) => tree?.groups?.filter((g: any) => g.key === 'start');
            const zh = served(await boot('holder').read('/meta/book/help_center/tree', {}, { 'accept-language': 'zh-CN' }), transport) as any;
            expect([zh?.label, authored(zh)?.map((g: any) => g.label)], transport).toEqual(['帮助中心', ['开始']]);
            // The entry beneath keeps its own `doc.translations` localization.
            expect(authored(zh)?.[0]?.entries?.map((e: any) => e.label), transport).toEqual(['入门']);
            const en = served(await boot('holder').read('/meta/book/help_center/tree', {}, { 'accept-language': 'en-US' }), transport) as any;
            expect([en?.label, authored(en)?.map((g: any) => g.label)], transport).toEqual(['Help Centre', ['Start']]);
            expect(authored(en)?.[0]?.entries?.map((e: any) => e.label), transport).toEqual(['Getting started']);
        }
    });
});

describe('[#20408] an undetermined field visibility (ADR-0106 D6 tier 2) serves the object schema `private, no-store` on both transports', () => {
    const OBJECT_PATHS = [
        '/meta/object', '/meta/objects', '/meta/object/invoice', '/meta/objects/invoice',
        // [#20478] The layered view's own route.
        '/meta/object/invoice/layers', '/meta/objects/invoice/layers',
    ];

    it('the reference: RestServer serves the unmasked schema under `private, no-store`, and a determined caller\'s answer carries no such header', async () => {
        for (const path of OBJECT_PATHS) {
            const undetermined = await bootRest('undetermined').read(path);
            expect({ status: undetermined.status, cacheControl: undetermined.cacheControl }, path).toEqual({ status: 200, cacheControl: 'private, no-store' });
            // [#27627] A determined caller's list and plain read are served
            // `private, no-cache` under the validator of their own body; the
            // layered view still owes no header at all.
            expect((await bootRest('non-holder').read(path)).cacheControl, path)
                .toBe(path.endsWith('/layers') ? undefined : 'private, no-cache');
        }
    });

    for (const path of OBJECT_PATHS) {
        const probes = path.split('/').length === 3 ? PARAM_PROBES : path.endsWith('/layers') ? LAYERS_PROBES : ITEM_PROBES;
        for (const probe of probes) {
            it(`GET ${path} ${probe.label} × undetermined`, async () => {
                const dispatcher = await bootDispatcher('undetermined').read(path, probe.query, probe.headers);
                const rest = await bootRest('undetermined').read(path, probe.query, probe.headers);
                const list = path.split('/').length === 3;
                const same = list
                    ? dispatcher.status === rest.status && dispatcher.code === rest.code
                        && JSON.stringify(dispatcher.items) === JSON.stringify(rest.items)
                        && dispatcher.cacheControl === rest.cacheControl
                    : sameAnswer(dispatcher, rest);
                expect(same ? [] : [mismatchOf('undetermined', dispatcher, rest)]).toEqual([]);
            });
        }
    }
});

/**
 * [#35707] A translation fault — an i18n service that resolves but whose
 * `getLocales` throws — on the list and the by-name read: both transports
 * answer 200 with the authored text and the same `translationWarning` beside
 * the served documents. The control, over the readable double, carries no
 * such member on either transport.
 */
describe('[#35707] a translation fault is said as translationWarning, the same on both transports', () => {
    const faulting = { ...i18nDouble, getLocales: () => { throw new Error('bundle offline'); } };
    const ZH = { 'accept-language': 'zh-CN' };
    /**
     * A booted transport whose list read answers the `{ type, items }`
     * envelope the real protocol answers: the double's bare array has no
     * member to carry the warning, and is answered as it came.
     */
    const enveloped = <T extends { protocol: any }>(boot: T): T => {
        const bare = boot.protocol.getMetaItems.getMockImplementation();
        boot.protocol.getMetaItems.mockImplementation(async (request: any) => ({ type: request.type, items: await bare(request) }));
        return boot;
    };
    for (const path of ['/meta/object', '/meta/object/invoice']) {
        it(`GET ${path} under zh-CN`, async () => {
            const dispatcher = await enveloped(bootDispatcher('holder', { i18n: faulting })).read(path, {}, ZH);
            const rest = await enveloped(bootRest('holder', { i18n: faulting })).read(path, {}, ZH);
            const list = path === '/meta/object';
            for (const answer of [dispatcher, rest]) {
                expect(answer.status).toBe(200);
                const doc = list ? answer.items?.find((o: any) => o?.name === 'invoice') : answer.item;
                expect(doc?.label).toBe('Invoice');
            }
            const warningOf = (answer: Answer, onDispatcher: boolean) => (onDispatcher ? answer.body?.data : answer.body)?.translationWarning;
            expect(warningOf(rest, false)).toBe('The translations could not be read, so labels and descriptions are served untranslated.');
            expect(JSON.stringify(rest.body)).not.toContain('bundle offline');
            expect(warningOf(dispatcher, true)).toBe(warningOf(rest, false));
            // CONTROL — the readable double: translated, and no member on either transport.
            const healthyDispatcher = await enveloped(bootDispatcher('holder')).read(path, {}, ZH);
            const healthyRest = await enveloped(bootRest('holder')).read(path, {}, ZH);
            expect(list ? healthyRest.items?.find((o: any) => o?.name === 'invoice')?.label : healthyRest.item?.label).toBe('发票');
            expect(warningOf(healthyRest, false)).toBeUndefined();
            expect(warningOf(healthyDispatcher, true)).toBeUndefined();
        });
    }
});
