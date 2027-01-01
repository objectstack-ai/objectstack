// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20156] THE CENSUS — every alternate read door of `GET /meta/:type/:name`
 * answers what the plain read answers for the same caller, or refuses.
 *
 * The plain single-item read applies a per-caller read gate for four kinds of
 * document: the ADR-0046 §6.7 docs audience (`doc`, `book`), the app nav filter
 * (`app`: `requiredPermissions`, the unpublished gate, the docs-audience entry
 * arm) and the ADR-0106 object-schema mask (`object`). The doors beside it —
 * `/layers`, the deprecated `?layers=true`, `/published`, `/history`, `/audit`
 * and `/diff` — used to serve the same document with none of those gates, so a
 * member who is refused `crm_admin_runbook` by the plain read got its body back
 * from three of them.
 *
 * ## What each door owes, by the kind of body it serves
 *
 *  - **`/published` serves ONE document**, the same representation the plain
 *    read serves: it answers exactly what the plain read answers — the same
 *    refusal, or the same pruned or masked document.
 *  - **`/layers`, `?layers=true`, `/diff` and [#20290] the plain read's
 *    `?state=draft` serve STORED versions** — the layers side by side, two
 *    versions compared, or the pending draft row. They carry the per-caller
 *    gates: the docs audience refuses what the plain read refuses, and the
 *    object mask projects as the plain read does (ADR-0106 D4 exempts every
 *    caller who may write a schema, so a masked version never reaches a
 *    writer).
 *
 *    For `app` they refuse, like every other door, an app the plain read
 *    refuses WHOLE (an app-level `requiredPermissions` the caller lacks; an
 *    unpublished app to a non-builder, ADR-0045 §3) — to an author as to
 *    anyone.
 *
 *    **The author exemption** (ruling 5856774816, letter B, confirmed
 *    5856866273 — `AUTHOR_EXEMPTION` below): on these doors a caller who
 *    may WRITE the app — the one the app's save door admits — reads the
 *    full stored version, and every other caller who may open it reads
 *    exactly what the plain read gives them, pruned. ADR-0106 D4's shape
 *    carried from object schemas to apps: read-to-display is pruned per
 *    user, read-to-edit is whole for whoever may edit, because Studio's
 *    designer saves back what it loaded and a pruned load would delete the
 *    withheld entries. [#20290] The draft is such a load: the designers
 *    merge `?state=draft` over the layered view and save the result back.
 *    The exemption is a CALLER property, honoured by these four doors and by
 *    no other: the rendered plain read (`?preview=draft` included) and
 *    `/published` still prune for an author.
 *
 *    [#20338] The draft door serves the draft only to a caller who may read
 *    drafts at all — the authoring capability `GET /meta/_drafts` asks
 *    (`readsDrafts` below). Anyone else is never handed one: `?state=draft`
 *    answers them what the plain read answers them, byte for byte.
 *  - **`/history` and `/audit` serve events, never a body**: they refuse where
 *    the plain read refuses the item whole, and otherwise serve the events.
 *
 *    [#20378] **`/diff` and `/history` are AUTHORING doors** (ruling
 *    5865708652, letter B, which narrows ruling 5856774816 item 2 for these
 *    two doors only). Both read `sys_metadata_history`, where a draft save is
 *    recorded exactly as an active save, so a caller who may not read drafts
 *    (`readsDrafts` below) is refused them exactly as `GET /meta/_drafts`
 *    refuses — 403 `FORBIDDEN`, before any read. Everything this census says
 *    about them holds for the callers they admit. `/layers` and
 *    `?layers=true` keep the pruned plain-read answer for everyone.
 *
 *    [#20441] **`/audit` is the third** (triage's grade 5871509797 carrying
 *    ruling 5865708652 to it): `sys_metadata_audit` records a draft save with
 *    `note: 'draft'`, its actor and its time, so it takes the same refusal
 *    before any read.
 *  - **`/references`** is declared exempt: it serves the identities of OTHER
 *    items that point at this one, never a member of this item's document.
 *
 * [#22639] And for three more under the list view and dashboard audience gate
 * (ruling 6095014058, letter A — `requiredPermissions`, all required, through
 * the app arm's one predicate): ONE list view and a dashboard the caller does
 * not hold are refused whole (`403 PERMISSION_DENIED`, the app's whole
 * refusal) on every door, author or not; a view container is served minus the
 * list views withheld, its author exempt on the stored-version doors as an
 * app's is; and an object's own `listViews` are pruned for every caller
 * ADR-0106 D4 does not exempt, on every door. Each is a subject below, with a
 * control: a view that names no capability is served to all.
 *
 * The dashboard widget gate (ADR-0057 D10) is NOT a per-caller gate — it asks
 * which optional services this deployment registered, and answers every caller
 * alike. The rendered single-document doors keep it (they answer what the plain
 * read answers); the stored-version doors — the draft read among them — serve
 * the stored dashboard, so a designer never loads — and saves back — a
 * dashboard minus a widget whose service is merely off in this deployment.
 *
 * [#40942] And a `skill` item's `instructions` reach only a caller who may
 * author metadata (`manage_metadata` or `studio.access`), the maintainer's
 * decision 「只对成员藏技能指令」: every other caller is served the skill
 * without that key on every read door, the qualified route included. That
 * subject keeps its own caller set and its own top-level `describe` at the end
 * of this file.
 *
 * ## The door list is read off the route table
 *
 * `DOORS` below is checked against every `GET` route the server registers under
 * `/meta/:type/:name`, so a door added later without a declared disposition
 * fails this file instead of passing it silently.
 */

import { describe, it, expect, vi } from 'vitest';
// Loaded at module top so collection, not a clocked case, pays the transform
// of the dependency `rest-server.ts` reaches lazily (`check:test-source-alias`).
import '@objectstack/objectql';
// Explicit `.js` extension: NodeNext resolution (see the sibling nav-gate tests).
import { RestServer } from './rest-server.js';
import {
    createMetaItemAnswer,
    createMetaListAnswer,
    createMetaItemReadGate,
    createMetaListReadGate,
    mayReadSkillInstructions,
} from './meta-item-read-gate.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const DOC_SECRET = 'Rotate the tenant signing keys before every release.';
const BOOK_SECRET = 'Restricted spine: the incident playbooks.';

const ADMIN_GUIDE = {
    name: 'admin_guide',
    label: 'Admin Guide',
    description: BOOK_SECRET,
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
const DOCS = [
    { name: 'crm_intro', label: 'Getting started', content: 'Welcome aboard.', _packageId: 'crm' },
    { name: 'crm_admin_runbook', label: 'Admin runbook', content: DOC_SECRET, _packageId: 'crm' },
];
const CRM_APP = {
    name: 'crm',
    label: 'CRM',
    navigation: [
        { id: 'nav_leads', type: 'object', label: 'Leads', objectName: 'lead' },
        { id: 'nav_finance_ledger', type: 'page', label: 'Ledger', pageName: 'ledger', requiredPermissions: ['finance.access'] },
        { id: 'nav_admin_runbook', type: 'doc', label: 'Admin runbook', doc: 'crm_admin_runbook' },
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
const OPS_DASHBOARD = {
    name: 'ops',
    label: 'Operations',
    widgets: [
        { id: 'w_open_cases', type: 'metric', label: 'Open cases' },
        // Bound to an optional service this deployment does not register.
        { id: 'w_org_kpi', type: 'metric', label: 'Organizations', requiresService: 'tenancy' },
    ],
};
const INVOICE_OBJECT = {
    name: 'invoice',
    label: 'Invoice',
    fields: {
        amount: { type: 'number', label: 'Amount' },
        secret_margin: { type: 'number', label: 'Margin' },
    },
};
const LEADS_VIEW = { name: 'all_leads', label: 'All leads', object: 'lead', columns: ['name'] };

// [#22639] The list view and dashboard audience gate (ruling 6095014058,
// letter A): `requiredPermissions`, a list of capabilities, all required.
// The reader holds `LEGAL_CAP`; the non-reader and the author do not.
const LEGAL_CAP = 'clm_legal_workbench.view';
/** ONE view — a view item, its list body (and so its key) under `config`. */
const LEGAL_QUEUE_VIEW = {
    name: 'clm_contract.legal_queue',
    object: 'clm_contract',
    viewKind: 'list',
    label: 'Legal intake queue',
    config: { type: 'grid', columns: ['matter_ref'], requiredPermissions: [LEGAL_CAP] },
};
/** A view CONTAINER: one named list view gated, the default `list` and `mine` not. */
const CONTRACT_VIEWS = {
    name: 'clm_contract',
    object: 'clm_contract',
    list: { type: 'grid', columns: ['name'] },
    listViews: {
        mine: { type: 'grid', columns: ['name'], label: 'My contracts' },
        legal_review: { type: 'grid', columns: ['name'], label: 'Legal review queue', requiredPermissions: [LEGAL_CAP] },
    },
};
const LEGAL_DASHBOARD = {
    name: 'legal_board',
    label: 'Legal board',
    requiredPermissions: [LEGAL_CAP],
    widgets: [{ id: 'w_open_matters', type: 'metric', label: 'Open matters' }],
};
/** An object's OWN list views, served inside `/meta/object` (the scope note 6096254862, item 1). */
const CONTRACT_OBJECT = {
    name: 'clm_contract',
    label: 'Contract',
    fields: { amount: { type: 'number', label: 'Amount' } },
    listViews: {
        mine: { type: 'grid', columns: ['amount'], label: 'My contracts' },
        legal_desk: { type: 'grid', columns: ['amount'], label: 'Legal desk', requiredPermissions: [LEGAL_CAP] },
    },
};
/** A type no per-caller gate judges. */
const LEAD_FLOW = { name: 'lead_intake', label: 'Lead intake' };

const STORE: Record<string, any[]> = {
    book: [ADMIN_GUIDE, HELP_CENTER],
    doc: DOCS,
    app: [CRM_APP, PAYROLL_APP, LAUNCHPAD_APP],
    dashboard: [OPS_DASHBOARD, LEGAL_DASHBOARD],
    object: [INVOICE_OBJECT, CONTRACT_OBJECT],
    view: [LEADS_VIEW, LEGAL_QUEUE_VIEW, CONTRACT_VIEWS],
    flow: [LEAD_FLOW],
};

/**
 * The PREVIOUS version each `/diff` compares against. Identity keys only, so
 * every other key arrives in the diff's `added` bucket with its whole value —
 * the shape `diffMetaItem` answers for an item's first revision — except the
 * object, whose `fields` arrive as a `changed` entry (both sides carry values).
 */
const previousVersionOf = (type: string, doc: any): any =>
    type === 'object'
        ? { name: doc.name, label: doc.label, fields: { amount: doc.fields.amount } }
        : { name: doc.name, label: doc.label };

// ── Callers ───────────────────────────────────────────────────────────────────

interface Caller {
    ctx?: { userId: string; systemPermissions: string[]; tenantId?: string };
    holdings: string[];
    readableFields: string[];
    /**
     * Does `PUT /meta/app/:name` admit this caller? DECLARED here and checked
     * against the save door itself below — the author exemption's predicate is
     * that door's answer (ruling 5856774816, item 1), so the census cannot
     * call a caller an author the save door refuses, or the reverse.
     */
    savesApps: boolean;
    /**
     * [#20338] Does `GET /meta/_drafts` admit this caller? DECLARED here and
     * checked against that door below: every draft door asks the predicate it
     * asks, so a caller it refuses is never served a draft by `?state=draft`.
     */
    readsDrafts: boolean;
}
const CALLERS: Record<'reader' | 'non-reader' | 'author' | 'anonymous', Caller> = {
    reader: {
        ctx: { userId: 'u_reader', systemPermissions: ['finance.access', 'payroll.access', 'studio.access', LEGAL_CAP] },
        holdings: ['crm_admin'],
        readableFields: ['amount', 'secret_margin'],
        savesApps: false,
        readsDrafts: true,
    },
    'non-reader': {
        ctx: { userId: 'u_member', systemPermissions: [] },
        holdings: [],
        readableFields: ['amount'],
        savesApps: false,
        readsDrafts: false,
    },
    // An author the plain read serves only PART of `crm`: they may write
    // metadata, but hold neither `finance.access` nor `crm_admin`. And no
    // builder capability either, so the unpublished `launchpad` stays
    // invisible to them (ADR-0045 §3 — the exemption lifts no whole refusal).
    author: {
        ctx: { userId: 'u_author', systemPermissions: ['manage_metadata'] },
        holdings: [],
        readableFields: ['amount'],
        savesApps: true,
        readsDrafts: true,
    },
    anonymous: { holdings: [], readableFields: [], savesApps: false, readsDrafts: false },
};
type CallerName = keyof typeof CALLERS;

// ── Harness ───────────────────────────────────────────────────────────────────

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

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');
const find = (type: unknown, name: unknown): any =>
    (STORE[singular(type)] ?? []).find((i: any) => i.name === name);

/** `diffShallow`'s top-level contract: added / removed / changed, whole values. */
function shallowDiff(from: Record<string, any>, to: Record<string, any>) {
    const added: any[] = [];
    const removed: any[] = [];
    const changed: any[] = [];
    for (const k of Object.keys(to)) {
        if (!(k in from)) added.push({ path: k, value: to[k] });
        else if (JSON.stringify(from[k]) !== JSON.stringify(to[k])) changed.push({ path: k, from: from[k], to: to[k] });
    }
    for (const k of Object.keys(from)) if (!(k in to)) removed.push({ path: k, value: from[k] });
    return { added, removed, changed };
}

function setup(who: CallerName | Caller) {
    const caller = typeof who === 'string' ? CALLERS[who] : who;
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: any) => clone(STORE[singular(type)] ?? [])),
        getMetaItem: vi.fn(async ({ type, name }: any) => {
            const found = find(type, name);
            return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
        }),
        // The shared cache's read, present on purpose: it serves the UNGATED
        // document, so a gated type the plain read's cache exclusion missed
        // would take this arm and redden its plain-read row below.
        getMetaItemCached: vi.fn(async ({ type, name }: any) => ({
            data: clone(find(type, name)),
            etag: { value: `etag-${singular(type)}-${name}`, weak: false },
        })),
        getMetaItemLayered: vi.fn(async ({ type, name }: any) => {
            const found = find(type, name);
            const layer = () => (found ? clone(found) : null);
            return { type: singular(type), name, code: layer(), overlay: layer(), effective: layer() };
        }),
        historyMetaItem: vi.fn(async ({ type, name }: any) => ({
            events: [{
                seq: 1, op: 'update', ref: { type: singular(type), name }, hash: null, parentHash: null,
                version: 2, actor: 'u_author', message: 'revised', ts: '2026-09-27T00:00:00.000Z', source: 'rest',
            }],
        })),
        auditMetaItem: vi.fn(async ({ type, name }: any) => ({
            events: [{ type: singular(type), name, operation: 'save', allowed: true, actor: 'u_author', at: '2026-09-27T00:00:00.000Z' }],
        })),
        diffMetaItem: vi.fn(async ({ type, name }: any) => {
            const t = singular(type);
            const found = find(type, name);
            const to = found ? clone(found) : {};
            const from = found ? previousVersionOf(t, clone(found)) : {};
            return { type: t, name, fromVersion: 1, toVersion: 2, ...shallowDiff(from, to) };
        }),
        // The save door's protocol call — reached only past its admission.
        saveMetaItem: vi.fn(async ({ type, name }: any) => ({ success: true, type: singular(type), name })),
        // [#20338] `GET /meta/_drafts` — reached only past its admission.
        listDrafts: vi.fn(async () => ({ items: [] })),
        findReferencesToMeta: vi.fn(async () => ({ references: [] })),
        findData: vi.fn().mockResolvedValue([]),
    };
    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    if (caller.ctx) {
        const ctx = caller.ctx;
        rest.resolveExecCtx = async () => clone(ctx);
    }
    rest.securityServiceProvider = async () => ({
        resolvePermissionSetNames: async () => caller.holdings,
        getMetadataReadableFields: async () => caller.readableFields,
    });
    // ADR-0057 D10 — `tenancy` is an optional service this deployment lacks.
    rest.serviceExistsProvider = (name: string) => name !== 'tenancy';
    rest.metadataServiceProvider = async () => ({
        getPublished: async (type: string, name: string) => clone(find(type, name)),
    });
    rest.registerRoutes();
    return { rest, protocol };
}

const META = '/api/v1/meta';

async function drive(rest: any, suffix: string, type: string, name: string, query: Record<string, string> = {}) {
    const path = `${META}/:type/:name${suffix}`;
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
    if (!route) throw new Error(`GET ${path} is not registered`);
    const res = makeRes();
    await route.handler({ method: 'GET', path: `${META}/${type}/${name}${suffix}`, params: { type, name }, query, body: {}, headers: {} }, res);
    return res;
}

/** `PUT /meta/:type/:name` — the save door whose admission IS the author exemption's predicate. */
async function save(rest: any, type: string, name: string, item: any) {
    const path = `${META}/:type/:name`;
    const route = rest.getRoutes().find((r: any) => r.method === 'PUT' && r.path === path);
    if (!route) throw new Error(`PUT ${path} is not registered`);
    const res = makeRes();
    await route.handler({ method: 'PUT', path: `${META}/${type}/${name}`, params: { type, name }, query: {}, body: item, headers: {} }, res);
    return res;
}

/** [#20338] `GET /meta/_drafts` — the door whose admission IS `readsDrafts`. */
async function listDrafts(rest: any) {
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/_drafts`);
    if (!route) throw new Error(`GET ${META}/_drafts is not registered`);
    const res = makeRes();
    await route.handler({ method: 'GET', path: `${META}/_drafts`, params: {}, query: {}, body: {}, headers: {} }, res);
    return res;
}

/** The ADR-0112 minimum: the status and the machine code, never the prose. */
const envelope = (res: any) => ({ status: res.statusCode, code: res.body?.code ?? res.body?.error?.code });
const text = (res: any): string => JSON.stringify(res.body ?? null);

// ── The doors, and what each owes ─────────────────────────────────────────────

type DoorKind = 'document' | 'stored' | 'events' | 'exempt';
/**
 * `serves` — what a `stored` door's body holds: the three `layers` side by
 * side, a `diff` of two versions, or the pending `draft` in the plain read's
 * envelope (its `item`).
 */
/**
 * `authoring` — [#20378] ruling 5865708652 (and [#20441] its carriage to
 * `/audit`): the door refuses a caller who may not read drafts (`readsDrafts`)
 * with the `GET /meta/_drafts` 403, before any read; the rest of its row holds
 * for the callers it admits.
 */
interface Door { kind: DoorKind; suffix: string; query?: Record<string, string>; reason?: string; serves?: 'layers' | 'diff' | 'draft'; authoring?: true }

const DOORS: Record<string, Door> = {
    '?layers=true': { kind: 'stored', suffix: '', query: { layers: 'true' }, serves: 'layers' },
    '/layers': { kind: 'stored', suffix: '/layers', serves: 'layers' },
    // [#20290] The plain read's draft branch: the pending draft ROW, a stored
    // version — not the rendered world, which is `?preview=draft`.
    '?state=draft': { kind: 'stored', suffix: '', query: { state: 'draft' }, serves: 'draft' },
    '/published': { kind: 'document', suffix: '/published' },
    '/diff': { kind: 'stored', suffix: '/diff', serves: 'diff', authoring: true },
    '/history': { kind: 'events', suffix: '/history', authoring: true },
    '/audit': { kind: 'events', suffix: '/audit', authoring: true },
    '/references': {
        kind: 'exempt',
        suffix: '/references',
        reason: 'serves the identities of OTHER items that reference this one, never a member of this item\'s document',
    },
};

/**
 * THE AUTHOR EXEMPTION — ruling 5856774816 (letter B, confirmed 5856866273).
 *
 * 「On the three stored-version doors (`/layers`, `?layers=true`, `/diff`) a
 * caller who may write the app reads the full stored version; every other
 * caller who may open the app reads exactly what the plain read gives them,
 * pruned.」 ADR-0106 D4's shape, carried from object schemas to apps: the
 * exemption is a CALLER property ("may write" = the save door admits them,
 * `savesApps` above, checked against that door below), and these three doors
 * are the only ones that honour it.
 *
 * [#20290] And on the plain read's `?state=draft` branch — the carrier
 * triage decided in 5859504238 under the same ruling's words: 「whoever can
 * save it must see it whole, or a save drops entries silently」. A draft is a
 * stored version, not a rendered one: Studio's designers merge it over the
 * layered view and save the result back.
 *
 * So on an exempt cell the door owes the STORED app whole where the plain
 * read would prune it — and nothing else changes: an app the plain read
 * refuses WHOLE is refused there too, author or not. Tests below hold the
 * exemption to exactly the author's partial `app` cells of exactly these
 * four doors: widening it to another door, to a rendered door, to a
 * non-author, or to a whole refusal fails them rather than passing silently.
 *
 * [#22639] …and a view CONTAINER, the one other document the gate prunes by
 * ENTRY (its `list` / `listViews`, under the list view audience gate of ruling
 * 6095014058): Studio's designer saves back the container it loaded, exactly as
 * it saves back an app. ONE list view and a dashboard are refused WHOLE (the
 * app's whole refusal), so the exemption lifts neither — and an object's own
 * list views follow ADR-0106 D4 on every door instead (the plain read's
 * `object` row: whoever may write a schema reads it whole).
 */
const AUTHOR_EXEMPTION = Object.freeze({
    ruling: '5856774816',
    /** [#20290] The draft read's carrier decision, under the same ruling. */
    draftCarrier: '5859504238',
    types: Object.freeze(['app', 'view']),
    doors: Object.freeze(['?layers=true', '/layers', '/diff', '?state=draft']),
});
const authorExempt = (type: string, doorName: string, callerName: CallerName): boolean =>
    AUTHOR_EXEMPTION.types.includes(type) && AUTHOR_EXEMPTION.doors.includes(doorName)
    && CALLERS[callerName].savesApps;

// ── The subjects, and what the plain read answers each caller ────────────────

/**
 * How the plain read answers one caller, DECLARED here and checked against the
 * plain read itself below — so the table cannot drift from the gate it mirrors.
 *
 *  - `whole`: 200, the document with nothing withheld.
 *  - `refused`: the plain read's refusal (status + code given).
 *  - `pruned`: 200, part of an app withheld from this caller.
 *  - `masked`: 200, an object schema minus the fields this caller may not read.
 *  - `deployment-pruned`: 200, minus a widget whose service is off in this deployment.
 */
type PlainAnswer =
    | { kind: 'whole' }
    | { kind: 'refused'; status: number; code: string }
    | { kind: 'pruned' }
    | { kind: 'masked' }
    | { kind: 'deployment-pruned' };

const ANON: PlainAnswer = { kind: 'refused', status: 401, code: 'UNAUTHENTICATED' };

interface Subject {
    type: string;
    name: string;
    /** Strings a caller the plain read withholds them from must never receive. */
    secrets: string[];
    plain: Record<CallerName, PlainAnswer>;
}

const SUBJECTS: Subject[] = [
    {
        type: 'doc', name: 'crm_admin_runbook', secrets: [DOC_SECRET],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, author: { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, anonymous: ANON },
    },
    {
        type: 'doc', name: 'crm_intro', secrets: [],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'whole' }, author: { kind: 'whole' }, anonymous: ANON },
    },
    {
        type: 'book', name: 'admin_guide', secrets: [BOOK_SECRET],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, author: { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, anonymous: ANON },
    },
    {
        type: 'app', name: 'crm', secrets: ['nav_finance_ledger', 'nav_admin_runbook'],
        // The plain read prunes for the AUTHOR too: read-to-display is per user.
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'pruned' }, author: { kind: 'pruned' }, anonymous: ANON },
    },
    {
        type: 'app', name: 'payroll', secrets: ['nav_payroll_runs'],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, author: { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, anonymous: ANON },
    },
    {
        type: 'app', name: 'launchpad', secrets: ['nav_launchpad_home'],
        plain: {
            reader: { kind: 'whole' },
            'non-reader': { kind: 'refused', status: 404, code: 'RESOURCE_NOT_FOUND' },
            author: { kind: 'refused', status: 404, code: 'RESOURCE_NOT_FOUND' },
            anonymous: ANON,
        },
    },
    {
        type: 'dashboard', name: 'ops', secrets: [],
        plain: {
            reader: { kind: 'deployment-pruned' },
            'non-reader': { kind: 'deployment-pruned' },
            author: { kind: 'deployment-pruned' },
            anonymous: ANON,
        },
    },
    {
        type: 'object', name: 'invoice', secrets: ['secret_margin'],
        // ADR-0106 D4: whoever may write a schema reads it whole.
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'masked' }, author: { kind: 'whole' }, anonymous: ANON },
    },
    // [#22639] The list view audience gate. Control: a view with no
    // `requiredPermissions` is served to every caller — no key, no gate.
    {
        type: 'view', name: 'all_leads', secrets: [],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'whole' }, author: { kind: 'whole' }, anonymous: ANON },
    },
    // ONE view: the holder is served it, everyone else refused it whole — the
    // app's whole refusal, to an author as to anyone.
    {
        type: 'view', name: 'clm_contract.legal_queue', secrets: ['matter_ref'],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, author: { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, anonymous: ANON },
    },
    // A view container: the gated named list view pruned, the rest served.
    {
        type: 'view', name: 'clm_contract', secrets: ['legal_review', 'Legal review queue'],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'pruned' }, author: { kind: 'pruned' }, anonymous: ANON },
    },
    // A dashboard: refused whole to a caller who does not hold it.
    {
        type: 'dashboard', name: 'legal_board', secrets: ['w_open_matters'],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, author: { kind: 'refused', status: 403, code: 'PERMISSION_DENIED' }, anonymous: ANON },
    },
    // An object's own list views: pruned for a caller ADR-0106 D4 does not
    // exempt; whoever may write the schema reads it whole.
    {
        type: 'object', name: 'clm_contract', secrets: ['legal_desk', 'Legal desk'],
        plain: { reader: { kind: 'whole' }, 'non-reader': { kind: 'pruned' }, author: { kind: 'whole' }, anonymous: ANON },
    },
];

/** The document the plain read served (its envelope's `item`). */
const plainItem = (res: any) => res.body?.item;
const navIds = (doc: any): string[] => (doc?.navigation ?? []).map((e: any) => e.id);
/** [#22639] A view container's or an object's list views, by key (`list` for a container's default). */
const listViewIds = (doc: any): string[] =>
    [...(doc?.list ? ['list'] : []), ...Object.keys(doc?.listViews ?? {})];
/** The entries a `pruned` answer withholds, per type, and the diff key that carries them. */
const prunedIds = (type: string, doc: any): string[] => (type === 'app' ? navIds(doc) : listViewIds(doc));
const prunedKey = (type: string): string => (type === 'app' ? 'navigation' : 'listViews');
const widgetIds = (doc: any): string[] => (doc?.widgets ?? []).map((w: any) => w.id);
const fieldNames = (doc: any): string[] => Object.keys(doc?.fields ?? {}).sort();

// ── The census ────────────────────────────────────────────────────────────────

describe('[#20156] the door list is read off the route table', () => {
    it('every GET route under /meta/:type/:name has a declared disposition, and every declared door is mounted', () => {
        const { rest } = setup('reader');
        const itemPath = `${META}/:type/:name`;
        const mounted = new Set<string>(
            rest.getRoutes()
                .filter((r: any) => r.method === 'GET' && typeof r.path === 'string'
                    && (r.path === itemPath || r.path.startsWith(`${itemPath}/`)))
                .map((r: any) => r.path.slice(itemPath.length)),
        );
        const declared = new Set<string>(['', ...Object.values(DOORS).map((d) => d.suffix)]);
        expect([...mounted].sort()).toEqual([...declared].sort());
    });
});

describe('[#20156] the plain read answers what the census declares', () => {
    for (const subject of SUBJECTS) {
        for (const callerName of Object.keys(CALLERS) as CallerName[]) {
            const want = subject.plain[callerName];
            it(`${subject.type}/${subject.name} × ${callerName} → ${want.kind}`, async () => {
                const { rest } = setup(callerName);
                const res = await drive(rest, '', subject.type, subject.name);
                const stored = find(subject.type, subject.name);
                if (want.kind === 'refused') {
                    expect(envelope(res)).toEqual({ status: want.status, code: want.code });
                    for (const s of subject.secrets) expect(text(res)).not.toContain(s);
                    return;
                }
                expect(res.statusCode).toBe(200);
                const item = plainItem(res);
                if (want.kind === 'pruned') expect(prunedIds(subject.type, item)).not.toEqual(prunedIds(subject.type, stored));
                if (want.kind === 'masked') expect(fieldNames(item)).not.toEqual(fieldNames(stored));
                if (want.kind === 'deployment-pruned') expect(widgetIds(item)).toEqual(['w_open_cases']);
                if (want.kind === 'whole') for (const s of subject.secrets) expect(text(res)).toContain(s);
                if (want.kind === 'pruned' || want.kind === 'masked') {
                    for (const s of subject.secrets) expect(text(res)).not.toContain(s);
                }
            });
        }
    }
});

const LAYERS = ['code', 'overlay', 'effective'] as const;
const bucketPaths = (diff: any): string[][] =>
    (['added', 'removed', 'changed'] as const).map((b) => (diff?.[b] ?? []).map((e: any) => e.path));
/** The stored versions a `layers` or `draft` door served, each as the gate served it. */
const servedVersions = (door: Door, res: any): any[] =>
    (door.serves === 'draft' ? [plainItem(res)] : LAYERS.map((layer) => res.body?.[layer]));
const servedLabels = (door: Door): string[] => (door.serves === 'draft' ? ['draft'] : [...LAYERS]);

describe(`[#20156 · #20290] ruling ${AUTHOR_EXEMPTION.ruling} — the author exemption is declared, and no wider than the author's partial app cells of four doors`, () => {
    it('it names exactly /layers, ?layers=true, /diff and ?state=draft — every stored-version door, and no other', () => {
        expect(AUTHOR_EXEMPTION.ruling).toBe('5856774816');
        expect(AUTHOR_EXEMPTION.draftCarrier).toBe('5859504238');
        // [#22639] The two types the gate prunes by entry: an app's navigation,
        // a view container's list views.
        expect([...AUTHOR_EXEMPTION.types].sort()).toEqual(['app', 'view']);
        // Literal, not derived from `DOORS`: a door is exempted by a deliberate
        // edit here, never by inheriting a kind.
        expect([...AUTHOR_EXEMPTION.doors].sort()).toEqual(['/diff', '/layers', '?layers=true', '?state=draft']);
        // ...and the literal is every stored-version door: none is left
        // pruning an author, none that renders is exempted.
        const storedDoors = Object.entries(DOORS).filter(([, d]) => d.kind === 'stored').map(([n]) => n);
        expect(storedDoors.sort()).toEqual([...AUTHOR_EXEMPTION.doors].sort());
    });

    it('the cells whose answer it changes are exactly the author\'s partial app and [#22639] view-container cells — no whole refusal, no other caller, no rendered door', () => {
        const changed: string[] = [];
        const stillRefused: string[] = [];
        for (const doorName of Object.keys(DOORS)) {
            for (const subject of SUBJECTS) {
                for (const callerName of Object.keys(CALLERS) as CallerName[]) {
                    if (!authorExempt(subject.type, doorName, callerName)) continue;
                    const want = subject.plain[callerName];
                    const cell = `${doorName} ${subject.type}/${subject.name} × ${callerName}`;
                    if (want.kind === 'refused') stillRefused.push(cell);
                    else if (want.kind !== 'whole') changed.push(cell);
                }
            }
        }
        expect(changed.sort()).toEqual([
            '/diff app/crm × author',
            '/diff view/clm_contract × author',
            '/layers app/crm × author',
            '/layers view/clm_contract × author',
            '?layers=true app/crm × author',
            '?layers=true view/clm_contract × author',
            '?state=draft app/crm × author',
            '?state=draft view/clm_contract × author',
        ]);
        // The whole refusals it does NOT lift — each is held to the plain
        // read's refusal by its census row below.
        expect(stillRefused.sort()).toEqual([
            '/diff app/launchpad × author',
            '/diff app/payroll × author',
            '/diff view/clm_contract.legal_queue × author',
            '/layers app/launchpad × author',
            '/layers app/payroll × author',
            '/layers view/clm_contract.legal_queue × author',
            '?layers=true app/launchpad × author',
            '?layers=true app/payroll × author',
            '?layers=true view/clm_contract.legal_queue × author',
            '?state=draft app/launchpad × author',
            '?state=draft app/payroll × author',
            '?state=draft view/clm_contract.legal_queue × author',
        ]);
    });

    it('its predicate is the save door\'s answer: `savesApps` is exactly who `PUT /meta/app/crm` — and [#22639] `PUT /meta/view/clm_contract` — admits', async () => {
        for (const [type, name, item] of [['app', 'crm', CRM_APP], ['view', 'clm_contract', CONTRACT_VIEWS]] as const) {
            for (const callerName of Object.keys(CALLERS) as CallerName[]) {
                const { rest, protocol } = setup(callerName);
                const res = await save(rest, type, name, clone(item));
                const cell = `${type} × ${callerName}`;
                if (CALLERS[callerName].savesApps) {
                    expect(res.statusCode, cell).toBe(200);
                    expect(protocol.saveMetaItem, cell).toHaveBeenCalledTimes(1);
                } else {
                    expect(envelope(res), cell).toEqual(
                        CALLERS[callerName].ctx
                            ? { status: 403, code: 'FORBIDDEN' }
                            : { status: 401, code: 'UNAUTHENTICATED' },
                    );
                    expect(protocol.saveMetaItem, cell).not.toHaveBeenCalled();
                }
            }
        }
    });

    it('[#20338] `readsDrafts` is exactly who `GET /meta/_drafts` admits — the predicate every draft door asks', async () => {
        for (const callerName of Object.keys(CALLERS) as CallerName[]) {
            const { rest, protocol } = setup(callerName);
            const res = await listDrafts(rest);
            if (CALLERS[callerName].readsDrafts) {
                expect(res.statusCode, callerName).toBe(200);
                expect(protocol.listDrafts, callerName).toHaveBeenCalledTimes(1);
            } else {
                expect(envelope(res), callerName).toEqual(
                    CALLERS[callerName].ctx
                        ? { status: 403, code: 'FORBIDDEN' }
                        : { status: 401, code: 'UNAUTHENTICATED' },
                );
                expect(protocol.listDrafts, callerName).not.toHaveBeenCalled();
            }
        }
    });
});

describe(`[#20156] every alternate door answers what the plain read answers, or refuses — save the author exemption of ruling ${AUTHOR_EXEMPTION.ruling}`, () => {
    for (const [doorName, door] of Object.entries(DOORS)) {
        if (door.kind === 'exempt') continue;
        describe(doorName, () => {
            for (const subject of SUBJECTS) {
                for (const callerName of Object.keys(CALLERS) as CallerName[]) {
                    const want = subject.plain[callerName];
                    // A whole refusal is refused to an author as to anyone.
                    const exempt = authorExempt(subject.type, doorName, callerName) && want.kind !== 'refused';
                    const title = `${subject.type}/${subject.name} × ${callerName}`
                        + (exempt ? ` — AUTHOR, ruling ${AUTHOR_EXEMPTION.ruling}: the full stored version` : '');
                    it(title, async () => {
                        const { rest, protocol } = setup(callerName);
                        const plain = await drive(rest, '', subject.type, subject.name);
                        protocol.getMetaItem.mockClear();
                        const res = await drive(rest, door.suffix, subject.type, subject.name, door.query);
                        const stored = find(subject.type, subject.name);
                        if (door.authoring && CALLERS[callerName].ctx && !CALLERS[callerName].readsDrafts) {
                            // [#20378] ruling 5865708652: an authoring door
                            // refuses a caller who may not read drafts exactly
                            // as `GET /meta/_drafts` does, whatever the plain
                            // read answers them — and before any read. (An
                            // anonymous caller is refused by the `/meta` auth
                            // gate first, as on every door.)
                            expect(envelope(res)).toEqual({ status: 403, code: 'FORBIDDEN' });
                            for (const s of subject.secrets) expect(text(res)).not.toContain(s);
                            expect(protocol.getMetaItem).not.toHaveBeenCalled();
                            expect(protocol.diffMetaItem).not.toHaveBeenCalled();
                            expect(protocol.historyMetaItem).not.toHaveBeenCalled();
                            expect(protocol.auditMetaItem).not.toHaveBeenCalled();
                            return;
                        }
                        if (door.serves === 'draft' && CALLERS[callerName].ctx) {
                            const asked = protocol.getMetaItem.mock.calls.map(([r]: any[]) => r?.state);
                            if (!CALLERS[callerName].readsDrafts) {
                                // [#20338] A caller who may not read drafts is
                                // never handed one: the protocol is not asked for
                                // the draft row, and the door answers what the
                                // plain read answers them, byte for byte.
                                expect(asked).not.toContain('draft');
                                expect(envelope(res)).toEqual(envelope(plain));
                                expect(res.body).toEqual(plain.body);
                                return;
                            }
                            // [#20290] The cell measured the draft branch: the
                            // protocol was asked for the draft row. (An anonymous
                            // caller is refused by the `/meta` auth gate before
                            // any read, on every door alike.)
                            expect(asked).toContain('draft');
                        }

                        if (exempt) {
                            // A caller who may write the app reads what is STORED —
                            // every entry the plain read withholds from them
                            // included, so a save of what they loaded keeps them.
                            expect(res.statusCode).toBe(200);
                            for (const s of subject.secrets) expect(text(res)).toContain(s);
                            if (door.serves === 'diff') {
                                expect(res.body).toEqual(await protocol.diffMetaItem.mock.results.at(-1)?.value);
                            } else {
                                for (const version of servedVersions(door, res)) expect(version).toEqual(stored);
                            }
                            return;
                        }

                        // A refusal of the item WHOLE is the plain read's refusal
                        // on every door: same status, same code, nothing withheld.
                        if (want.kind === 'refused') {
                            expect(envelope(res)).toEqual(envelope(plain));
                            for (const s of subject.secrets) expect(text(res)).not.toContain(s);
                            return;
                        }

                        if (door.kind === 'events') {
                            expect(res.statusCode).toBe(200);
                            expect(Array.isArray(res.body?.events)).toBe(true);
                            return;
                        }

                        if (door.kind === 'document') {
                            expect(res.statusCode).toBe(200);
                            const served = res.body;
                            const expected = plainItem(plain);
                            if (subject.type === 'app') expect(navIds(served)).toEqual(navIds(expected));
                            if (subject.type === 'dashboard') expect(widgetIds(served)).toEqual(widgetIds(expected));
                            if (subject.type === 'object') expect(fieldNames(served)).toEqual(fieldNames(expected));
                            // [#22639] The list views withheld from this caller.
                            if (subject.type === 'view' || subject.type === 'object') {
                                expect(listViewIds(served)).toEqual(listViewIds(expected));
                            }
                            if (want.kind === 'whole') for (const s of subject.secrets) expect(text(res)).toContain(s);
                            else for (const s of subject.secrets) expect(text(res)).not.toContain(s);
                            return;
                        }

                        // door.kind === 'stored'
                        expect(res.statusCode).toBe(200);
                        if (want.kind === 'pruned') {
                            // Every other caller who may open the app reads exactly
                            // what the plain read gives them, pruned — on every
                            // layer, and on both sides of a diff, whose entries
                            // are kept and whose VALUES are the pruned ones.
                            for (const s of subject.secrets) expect(text(res)).not.toContain(s);
                            // [#22639] An app's navigation, or a view
                            // container's / an object's list views.
                            const expected = prunedIds(subject.type, plainItem(plain));
                            const key = prunedKey(subject.type);
                            if (door.serves === 'diff') {
                                const raw = await protocol.diffMetaItem.mock.results.at(-1)?.value;
                                expect(bucketPaths(res.body)).toEqual(bucketPaths(raw));
                                const value = res.body?.added?.find((e: any) => e.path === key)?.value;
                                expect(prunedIds(subject.type, { [key]: value })).toEqual(
                                    prunedIds(subject.type, { [key]: plainItem(plain)?.[key] }),
                                );
                            } else {
                                for (const version of servedVersions(door, res)) expect(prunedIds(subject.type, version)).toEqual(expected);
                            }
                            return;
                        }
                        if (want.kind === 'masked') {
                            for (const s of subject.secrets) expect(text(res)).not.toContain(s);
                            if (door.serves !== 'diff') {
                                for (const version of servedVersions(door, res)) {
                                    expect(fieldNames(version)).toEqual(fieldNames(plainItem(plain)));
                                }
                            }
                            return;
                        }
                        if (want.kind === 'deployment-pruned') {
                            // Not a per-caller gate: the stored dashboard, widget and all.
                            expect(text(res)).toContain('w_org_kpi');
                            if (door.serves !== 'diff') {
                                for (const version of servedVersions(door, res)) expect(widgetIds(version)).toEqual(widgetIds(stored));
                            }
                            return;
                        }
                        // whole
                        for (const s of subject.secrets) expect(text(res)).toContain(s);
                        if (door.serves !== 'diff') {
                            for (const version of servedVersions(door, res)) {
                                expect(version).toEqual(stored);
                            }
                        }
                    });
                }
            }
        });
    }
});

// ── The edges the census rows do not reach ────────────────────────────────────

describe('[#20156] edges', () => {
    it('/layers judges EVERY layer: a code layer the caller may not read is not served beside an effective one they may', async () => {
        const { rest, protocol } = setup('non-reader');
        // The shipped book is set-gated; an overlay opened it to the org.
        const opened = { ...clone(ADMIN_GUIDE), audience: 'org', description: 'Open to everyone now.' };
        protocol.getMetaItemLayered.mockImplementation(async () => ({
            type: 'book', name: 'admin_guide', code: clone(ADMIN_GUIDE), overlay: opened, effective: opened,
        }));
        const res = await drive(rest, '/layers', 'book', 'admin_guide');

        expect(envelope(res)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(text(res)).not.toContain(BOOK_SECRET);
    });

    it('a gate-input FAULT is the fault on every door — never a 403, never the body [#20129 carried to the doors]', async () => {
        // The docs audience reads the books; that read fails. Read as `[]` it
        // would grant (no gated book anywhere), so every door hands the fault
        // to the route instead — the plain read's own answer since #20129,
        // and a holder is not told they hold nothing.
        const { rest, protocol } = setup('reader');
        const listRead = protocol.getMetaItems.getMockImplementation();
        protocol.getMetaItems.mockImplementation(async (request: any) => {
            if (singular(request?.type) === 'book') {
                throw Object.assign(new Error('The metadata store could not be read.'), { code: 'SERVICE_UNAVAILABLE', status: 503 });
            }
            return listRead(request);
        });
        const plainDoc = await drive(rest, '', 'doc', 'crm_admin_runbook');
        expect(envelope(plainDoc)).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        for (const [doorName, door] of Object.entries(DOORS)) {
            if (door.kind === 'exempt') continue;
            const res = await drive(rest, door.suffix, 'doc', 'crm_admin_runbook', door.query);
            expect(envelope(res), doorName).toEqual(envelope(plainDoc));
            expect(text(res), doorName).not.toContain(DOC_SECRET);
        }
        // An app's docs-audience entry arm takes the plain read's composite
        // answer on the single-document door: the `doc` entries left out, the
        // rest of the navigation served.
        const plainApp = await drive(rest, '', 'app', 'crm');
        const published = await drive(rest, '/published', 'app', 'crm');
        expect(plainApp.statusCode).toBe(200);
        expect(navIds(published.body)).toEqual(navIds(plainItem(plainApp)));
        expect(navIds(published.body)).not.toContain('nav_admin_runbook');
        // [ruling 5856774816] And on a stored-version door, to a caller who
        // may not write the app (this reader holds `crm_admin` but not
        // `manage_metadata`): the same composite answer, never the stored app.
        const layers = await drive(rest, '/layers', 'app', 'crm');
        expect(layers.statusCode).toBe(200);
        for (const layer of LAYERS) expect(navIds(layers.body?.[layer]), layer).toEqual(navIds(plainItem(plainApp)));
    });

    it('[ruling 5856774816 · ADR-0131 D6] "may write" is the save door\'s WHOLE question, not a capability name: a holder of the retired `manage_org_presentation` writes nothing, so the app is pruned for them', async () => {
        // `manage_org_presentation` used to admit an org-scoped save of an
        // org-overridable type; it retired with the per-organization overlay
        // axis, so its holder is no writer of any type.
        const presenter: Caller = {
            ctx: { userId: 'u_presenter', systemPermissions: ['manage_org_presentation'], tenantId: 'org_1' },
            holdings: [],
            readableFields: ['amount'],
            savesApps: false,
            // [#20338] No authoring capability either, so `?state=draft`
            // serves them the published app — pruned, as below.
            readsDrafts: false,
        };
        const { rest, protocol } = setup(presenter);

        // The view's save door refuses them — the door the capability opened...
        const view = await save(rest, 'view', 'all_leads', clone(LEADS_VIEW));
        expect(envelope(view)).toEqual({ status: 403, code: 'FORBIDDEN' });
        // ...and so does the app's.
        const app = await save(rest, 'app', 'crm', clone(CRM_APP));
        expect(envelope(app)).toEqual({ status: 403, code: 'FORBIDDEN' });
        expect(protocol.saveMetaItem).not.toHaveBeenCalled();
        // ...so every stored-version door serves them the plain read's pruned app
        // — save `/diff`, an authoring door that refuses them outright
        // ([#20378] ruling 5865708652: they may not read drafts either).
        const plain = await drive(rest, '', 'app', 'crm');
        const expected = navIds(plainItem(plain));
        expect(expected).not.toEqual(navIds(CRM_APP));
        for (const doorName of AUTHOR_EXEMPTION.doors) {
            const door = DOORS[doorName];
            const res = await drive(rest, door.suffix, 'app', 'crm', door.query);
            if (door.authoring) {
                expect(envelope(res), doorName).toEqual({ status: 403, code: 'FORBIDDEN' });
                for (const s of ['nav_finance_ledger', 'nav_admin_runbook']) expect(text(res), doorName).not.toContain(s);
                continue;
            }
            expect(res.statusCode, doorName).toBe(200);
            for (const s of ['nav_finance_ledger', 'nav_admin_runbook']) expect(text(res), doorName).not.toContain(s);
            if (door.serves === 'diff') {
                const navigation = res.body?.added?.find((e: any) => e.path === 'navigation')?.value;
                expect(navIds({ navigation }), doorName).toEqual(expected);
            } else {
                const labels = servedLabels(door);
                servedVersions(door, res).forEach((version, i) => {
                    expect(navIds(version), `${doorName} ${labels[i]}`).toEqual(expected);
                });
            }
        }
    });

    // [#20378] Both edges below drive an ADMITTED caller: a caller who may not
    // read drafts is refused `/diff` and `/history` before any read (the
    // census rows above), so the question these edges ask is only open for one
    // who may.
    it('a gated type with nothing behind the name: /diff answers the plain read\'s absence, /history its events', async () => {
        const { rest, protocol } = setup('reader');
        // Nothing behind the name: no item, and no layer either (a deleted item).
        protocol.getMetaItem.mockImplementation(async ({ type, name }: any) => ({ type: singular(type), name, item: undefined }));
        protocol.getMetaItemLayered.mockImplementation(async ({ type, name }: any) => ({
            type: singular(type), name, code: null, overlay: null, effective: null,
        }));
        const diff = await drive(rest, '/diff', 'doc', 'crm_admin_runbook');
        const history = await drive(rest, '/history', 'doc', 'crm_admin_runbook');

        expect(envelope(diff)).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
        // [#24210] Unchanged by the withheld-item answer: already the plain read's nested body.
        expect(diff.body).toEqual({ error: { code: 'RESOURCE_NOT_FOUND', message: 'Metadata item not found or access denied.' } });
        expect(text(diff)).not.toContain(DOC_SECRET);
        expect(history.statusCode).toBe(200);
        expect(Array.isArray(history.body?.events)).toBe(true);
    });

    // [#7557, #24210] A disabled package's item: the by-name read withholds it
    // (no item) while its layers still resolve. The event and diff doors give
    // it the plain read's answer, absence, never the events or the diff past
    // the gate. Driven with a caller the item's own gate refuses, who is
    // admitted to the doors themselves (an author: `manage_metadata`).
    it('[#24210] a gated item the plain read withholds: /history, /audit and /diff answer 404 RESOURCE_NOT_FOUND, never past the gate', async () => {
        for (const [type, name] of [['dashboard', 'legal_board'], ['app', 'payroll']] as const) {
            const { rest, protocol } = setup('author');
            // Control: enabled, the gate refuses this caller the item whole.
            for (const suffix of ['/history', '/audit', '/diff']) {
                const res = await drive(rest, suffix, type, name);
                expect(envelope(res), `${type} ${suffix} enabled`).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
            }
            protocol.getMetaItem.mockImplementation(async ({ type: t, name: n }: any) => ({
                type: singular(t), name: n, item: undefined, lock: 'none', editable: true, deletable: true, resettable: false,
            }));
            protocol.historyMetaItem.mockClear();
            protocol.auditMetaItem.mockClear();
            protocol.diffMetaItem.mockClear();
            // [#24210] The plain read's own answer for this withheld item, the
            // missing name's nested body (`sendMetaItemAbsent`), is the one
            // these doors give, byte for byte: not the flat `{ error, code }`.
            const plain = await drive(rest, '', type, name);
            expect({ status: plain.statusCode, body: plain.body }).toEqual({
                status: 404,
                body: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Metadata item not found or access denied.' } },
            });
            for (const suffix of ['/history', '/audit', '/diff']) {
                const res = await drive(rest, suffix, type, name);
                expect(envelope(res), `${type} ${suffix} withheld`).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
                expect(text(res), `${type} ${suffix} withheld body`).toBe(text(plain));
                expect(text(res), `${type} ${suffix}`).not.toContain('w_open_matters');
                expect(text(res), `${type} ${suffix}`).not.toContain('nav_payroll_runs');
            }
            expect(protocol.historyMetaItem).not.toHaveBeenCalled();
            expect(protocol.auditMetaItem).not.toHaveBeenCalled();
            expect(protocol.diffMetaItem).not.toHaveBeenCalled();
        }
    });

    it('a type no per-caller gate judges costs its event and diff doors no extra read', async () => {
        // [#22639] Re-subjected from `view`, which the list view audience gate
        // now judges per caller, to `flow`, which no gate judges.
        const { rest, protocol } = setup('reader');
        for (const suffix of ['/history', '/audit', '/diff']) {
            protocol.getMetaItem.mockClear();
            const res = await drive(rest, suffix, 'flow', 'lead_intake');
            expect(res.statusCode, suffix).toBe(200);
            expect(protocol.getMetaItem, suffix).not.toHaveBeenCalled();
        }
    });
});

// ── [#40942] A skill's instructions reach only a metadata author ──────────────
//
// The maintainer's decision 「只对成员藏技能指令」: a `skill` item's
// `instructions` are served only to a caller who may author metadata
// (`manage_metadata` or `studio.access`); every other key, and every other
// type, is served as before. Driven through `RestServer`'s own route table,
// one row per read door that serves a skill's body: the list, the plain read's
// cached arm (the default door) and its uncached arm, the qualified route
// (`/meta/:type/:ns/:name`, both of its arms), `?state=draft`, `/layers`,
// `?layers=true` and `/published`. The authoring trail (`/history`, `/audit`,
// `/diff`) is pinned as refusing a non-author before any read, which is why it
// needs no strip. The two shared chains the runtime dispatcher calls are
// driven directly too.
//
// The regression half: the strip is a projection of what a door SENDS. The
// stored item is never mutated, and a system caller (the in-process reader) is
// served it whole, so the runtime that loads skills is unaffected.

describe('[#40942] a skill\'s instructions reach only a caller who may author metadata', () => {
    const SKILL_SECRET = 'Never discount below 18% without the CFO; escalate any deal over 2M.';
    const DEAL_DESK = {
        name: 'deal_desk',
        label: 'Deal desk',
        description: 'Helps the sales team price a deal.',
        instructions: SKILL_SECRET,
        tools: ['query_records'],
        _packageId: 'crm',
    };
    const SKILL_STORE: Record<string, any[]> = { skill: [DEAL_DESK] };
    const findSkill = (type: unknown, name: unknown): any =>
        (SKILL_STORE[singular(type)] ?? []).find((i) => i.name === name);

    const SKILL_CALLERS = {
        member: { userId: 'u_member', systemPermissions: [] as string[] },
        // An organization administrator: `setup.access` reads drafts, but admits
        // neither the authoring trail nor a `/meta` write.
        'setup-admin': { userId: 'u_org_admin', systemPermissions: ['setup.access'] },
        studio: { userId: 'u_studio', systemPermissions: ['studio.access'] },
        author: { userId: 'u_author', systemPermissions: ['manage_metadata'] },
    } as const;
    type SkillCallerName = keyof typeof SKILL_CALLERS;
    const ADMITTED: readonly SkillCallerName[] = ['studio', 'author'];
    const WITHHELD: readonly SkillCallerName[] = ['member', 'setup-admin'];

    function setupSkill(who: SkillCallerName) {
        const ctx = SKILL_CALLERS[who];
        const protocol: any = {
            getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
            getMetaTypes: vi.fn().mockResolvedValue([]),
            getMetaItems: vi.fn(async ({ type }: any) => ({ type: singular(type), items: clone(SKILL_STORE[singular(type)] ?? []) })),
            getMetaItem: vi.fn(async ({ type, name }: any) => {
                const found = findSkill(type, name);
                return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
            }),
            // The shared cache's read: it serves the UNGATED document, so a type
            // the cached arm does not judge would ship the instructions here.
            getMetaItemCached: vi.fn(async ({ type, name }: any) => ({
                data: clone(findSkill(type, name)),
                etag: { value: `etag-${singular(type)}-${name}`, weak: false },
            })),
            getMetaItemLayered: vi.fn(async ({ type, name }: any) => {
                const found = findSkill(type, name);
                const layer = () => (found ? clone(found) : null);
                return { type: singular(type), name, code: layer(), overlay: layer(), effective: layer() };
            }),
            // The qualified route's address read (ADR-0150 D5): `crm` names the
            // skill's package, `_env` the environment.
            resolveMetaItemAddress: vi.fn(({ segment }: any) => {
                if (segment === '_env') return { kind: 'environment' };
                if (segment === 'crm') return { kind: 'namespace', namespace: 'crm', packageId: 'crm' };
                return undefined;
            }),
            historyMetaItem: vi.fn(async () => ({ events: [] })),
            auditMetaItem: vi.fn(async () => ({ events: [] })),
            diffMetaItem: vi.fn(async () => ({ added: [], removed: [], changed: [] })),
            findData: vi.fn().mockResolvedValue([]),
        };
        const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
        rest.resolveExecCtx = async () => clone(ctx);
        rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => [] });
        rest.serviceExistsProvider = () => true;
        rest.metadataServiceProvider = async () => ({
            getPublished: async (type: string, name: string) => clone(findSkill(type, name)),
        });
        rest.registerRoutes();
        return { rest, protocol };
    }

    async function driveSkillItem(rest: any, suffix: string, query: Record<string, string> = {}, headers: Record<string, string> = {}) {
        const path = `${META}/:type/:name${suffix}`;
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!route) throw new Error(`GET ${path} is not registered`);
        const res = makeRes();
        await route.handler({
            method: 'GET', path: `${META}/skill/deal_desk${suffix}`,
            params: { type: 'skill', name: 'deal_desk' }, query, body: {}, headers,
        }, res);
        return res;
    }

    async function driveSkillQualified(rest: any, ns: string, query: Record<string, string> = {}) {
        const path = `${META}/:type/:ns/:name`;
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!route) throw new Error(`GET ${path} is not registered`);
        const res = makeRes();
        await route.handler({
            method: 'GET', path: `${META}/skill/${ns}/deal_desk`,
            params: { type: 'skill', ns, name: 'deal_desk' }, query, body: {}, headers: {},
        }, res);
        return res;
    }

    async function driveSkillList(rest: any, type = 'skill') {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/:type`);
        if (!route) throw new Error(`GET ${META}/:type is not registered`);
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}/${type}`, params: { type }, query: {}, body: {}, headers: {} }, res);
        return res;
    }

    /** The skill bodies a door's answer carries, wherever its shape puts them. */
    function skillBodies(body: any): any[] {
        if (!body || typeof body !== 'object') return [];
        if (Array.isArray(body)) return body.flatMap(skillBodies);
        const out: any[] = [];
        if (body.name === 'deal_desk' && 'description' in body) out.push(body);
        for (const value of Object.values(body)) if (value && typeof value === 'object') out.push(...skillBodies(value));
        return out;
    }

    /** What a door owes: 200, at least one skill body, every body without (or with) `instructions`, the rest intact. */
    function expectSkillServed(res: any, instructions: 'withheld' | 'served') {
        expect(res.statusCode).toBe(200);
        const bodies = skillBodies(res.body);
        expect(bodies.length).toBeGreaterThan(0);
        for (const body of bodies) {
            expect(body.description).toBe(DEAL_DESK.description);
            expect(body.tools).toEqual(DEAL_DESK.tools);
            if (instructions === 'withheld') expect(body).not.toHaveProperty('instructions');
            else expect(body.instructions).toBe(SKILL_SECRET);
        }
        if (instructions === 'withheld') expect(text(res)).not.toContain(SKILL_SECRET);
    }

    interface SkillDoor { drive: (rest: any) => Promise<any> }
    const SKILL_DOORS: Record<string, SkillDoor> = {
        // The default door: `metadata.enableCache` is on and the protocol has a
        // cached read, so a plain read takes the cached arm.
        'plain (cached arm)': { drive: (rest) => driveSkillItem(rest, '') },
        // A `?package=` read bypasses the cache: the uncached arm, THE item chain.
        'plain (uncached arm)': { drive: (rest) => driveSkillItem(rest, '', { package: 'crm' }) },
        // The qualified route hands off to the same item handler: a namespace
        // sets `?package=` (the uncached arm), `_env` reads the plain way.
        'qualified /meta/skill/crm/deal_desk': { drive: (rest) => driveSkillQualified(rest, 'crm') },
        'qualified /meta/skill/_env/deal_desk': { drive: (rest) => driveSkillQualified(rest, '_env') },
        '/layers': { drive: (rest) => driveSkillItem(rest, '/layers') },
        '?layers=true': { drive: (rest) => driveSkillItem(rest, '', { layers: 'true' }) },
        '/published': { drive: (rest) => driveSkillItem(rest, '/published') },
    };

    describe('the REST read doors', () => {
        describe('GET /meta/skill (the list)', () => {
            for (const who of WITHHELD) {
                it(`withholds instructions from ${who}`, async () => {
                    const { rest } = setupSkill(who);
                    expectSkillServed(await driveSkillList(rest), 'withheld');
                });
            }
            for (const who of ADMITTED) {
                it(`serves instructions to ${who}`, async () => {
                    const { rest } = setupSkill(who);
                    expectSkillServed(await driveSkillList(rest), 'served');
                });
            }
            it('withholds them under the plural spelling too', async () => {
                const { rest } = setupSkill('member');
                expectSkillServed(await driveSkillList(rest, 'skills'), 'withheld');
            });
        });

        for (const [doorName, door] of Object.entries(SKILL_DOORS)) {
            describe(`GET /meta/skill/:name — ${doorName}`, () => {
                for (const who of WITHHELD) {
                    it(`withholds instructions from ${who}`, async () => {
                        const { rest } = setupSkill(who);
                        expectSkillServed(await door.drive(rest), 'withheld');
                    });
                }
                for (const who of ADMITTED) {
                    it(`serves instructions to ${who}`, async () => {
                        const { rest } = setupSkill(who);
                        expectSkillServed(await door.drive(rest), 'served');
                    });
                }
            });
        }

        it('the cached arm is the one the plain read took, and the uncached arm is not', async () => {
            const cached = setupSkill('member');
            await driveSkillItem(cached.rest, '');
            expect(cached.protocol.getMetaItemCached).toHaveBeenCalled();
            const uncached = setupSkill('member');
            await driveSkillItem(uncached.rest, '', { package: 'crm' });
            expect(uncached.protocol.getMetaItemCached).not.toHaveBeenCalled();
        });

        it('the qualified route reached the item handler on both of its arms', async () => {
            const namespaced = setupSkill('member');
            await driveSkillQualified(namespaced.rest, 'crm');
            expect(namespaced.protocol.resolveMetaItemAddress).toHaveBeenCalled();
            expect(namespaced.protocol.getMetaItem).toHaveBeenCalledWith(expect.objectContaining({ packageId: 'crm' }));
            expect(namespaced.protocol.getMetaItemCached).not.toHaveBeenCalled();
            const environment = setupSkill('member');
            await driveSkillQualified(environment.rest, '_env');
            expect(environment.protocol.resolveMetaItemAddress).toHaveBeenCalled();
            expect(environment.protocol.getMetaItemCached).toHaveBeenCalled();
        });

        it('?state=draft withholds instructions from a draft reader who may not author (setup.access)', async () => {
            const { rest, protocol } = setupSkill('setup-admin');
            const res = await driveSkillItem(rest, '', { state: 'draft' });
            // The draft switch was admitted (the uncached arm read the draft row) …
            expect(protocol.getMetaItem).toHaveBeenCalledWith(expect.objectContaining({ state: 'draft' }));
            // … and the row is served without its instructions.
            expectSkillServed(res, 'withheld');
        });

        it('?state=draft serves the whole draft to an author, who saves back what it loads', async () => {
            const { rest } = setupSkill('author');
            expectSkillServed(await driveSkillItem(rest, '', { state: 'draft' }), 'served');
        });

        it('the cached arm answers a member and an author two different validators', async () => {
            const member = await driveSkillItem(setupSkill('member').rest, '');
            const author = await driveSkillItem(setupSkill('author').rest, '');
            expect(member.headers.ETag).toBeDefined();
            expect(author.headers.ETag).toBeDefined();
            expect(member.headers.ETag).not.toBe(author.headers.ETag);
            // A member revalidating with the author's validator is served a body, never a 304.
            const revalidated = await driveSkillItem(setupSkill('member').rest, '', {}, { 'if-none-match': author.headers.ETag });
            expect(revalidated.statusCode).toBe(200);
            expect(text(revalidated)).not.toContain(SKILL_SECRET);
        });

        for (const suffix of ['/history', '/audit', '/diff']) {
            it(`${suffix} refuses a non-author before any read (the authoring trail needs no strip)`, async () => {
                for (const who of WITHHELD) {
                    const { rest, protocol } = setupSkill(who);
                    const res = await driveSkillItem(rest, suffix);
                    expect(envelope(res)).toEqual({ status: 403, code: 'FORBIDDEN' });
                    expect(text(res)).not.toContain(SKILL_SECRET);
                    expect(protocol.historyMetaItem).not.toHaveBeenCalled();
                    expect(protocol.auditMetaItem).not.toHaveBeenCalled();
                    expect(protocol.diffMetaItem).not.toHaveBeenCalled();
                }
            });
        }
    });

    function chainSources(caller: unknown) {
        return {
            resolveCaller: async () => caller,
            resolveSecurityService: async () => undefined,
            serviceProbe: () => undefined,
            listMetaItems: () => undefined,
            requestLocale: () => undefined,
            translateList: async (_type: string, items: unknown) => items,
            translateEnvelope: async (answer: any, document: unknown) => ({ ...answer, item: document }),
            resolveEndpointMatcher: async () => undefined,
            notifyMissingEndpointMatcher: () => undefined,
            resolveObjectMasker: async () => async () => ({ kind: 'passthrough' }),
        } as any;
    }

    describe('the shared chains the runtime dispatcher calls (both transports)', () => {
        it('createMetaListAnswer withholds them from a member and serves them to an author', async () => {
            const member = await createMetaListAnswer(chainSources(SKILL_CALLERS.member), { metaType: 'skill', query: {}, previewDrafts: false })(
                { type: 'skill', items: [clone(DEAL_DESK)] },
            );
            expect(member.ok).toBe(true);
            expect(JSON.stringify((member as any).data)).not.toContain(SKILL_SECRET);
            expect((member as any).data.items[0]).toMatchObject({ name: 'deal_desk', description: DEAL_DESK.description });

            const author = await createMetaListAnswer(chainSources(SKILL_CALLERS.author), { metaType: 'skill', query: {}, previewDrafts: false })(
                { type: 'skill', items: [clone(DEAL_DESK)] },
            );
            expect((author as any).data.items[0].instructions).toBe(SKILL_SECRET);
        });

        it('createMetaItemAnswer withholds them from a member and serves them to a studio.access holder', async () => {
            const request = {
                metaType: 'skill', name: 'deal_desk',
                policy: { arms: 'all', app: 'gate' } as const,
                maskPosture: { kind: 'passthrough' } as any,
            };
            const member = await createMetaItemAnswer(chainSources(SKILL_CALLERS.member), request)({ item: clone(DEAL_DESK) });
            expect(member.kind).toBe('serve');
            expect(JSON.stringify((member as any).envelope)).not.toContain(SKILL_SECRET);
            expect((member as any).envelope.item).toMatchObject({ name: 'deal_desk', tools: DEAL_DESK.tools });

            const studio = await createMetaItemAnswer(chainSources(SKILL_CALLERS.studio), request)({ item: clone(DEAL_DESK) });
            expect((studio as any).envelope.item.instructions).toBe(SKILL_SECRET);
        });

        it('only the skill type is touched: an agent item keeps its instructions for a member', async () => {
            const agent = { name: 'helper', instructions: SKILL_SECRET };
            const verdict = await createMetaItemReadGate(chainSources(SKILL_CALLERS.member), 'agent', 'helper', [agent], { arms: 'all', app: 'gate' })(agent);
            expect(verdict).toEqual({ kind: 'serve', document: agent });
            const listed = await createMetaListReadGate(chainSources(SKILL_CALLERS.member), 'agent')([agent]);
            expect(listed[0]).toBe(agent);
        });
    });

    describe('regression: the store and the in-process reader keep the whole skill', () => {
        it('a member read never mutates the stored item it was handed', async () => {
            const stored = clone(DEAL_DESK);
            const verdict = await createMetaItemReadGate(chainSources(SKILL_CALLERS.member), 'skill', 'deal_desk', [stored], { arms: 'all', app: 'gate' })(stored);
            expect(verdict.kind).toBe('serve');
            expect((verdict as any).document).not.toHaveProperty('instructions');
            expect(stored.instructions).toBe(SKILL_SECRET);

            const items = [clone(DEAL_DESK)];
            const listed = await createMetaListReadGate(chainSources(SKILL_CALLERS.member), 'skill')(items);
            expect(listed[0]).not.toHaveProperty('instructions');
            expect(items[0].instructions).toBe(SKILL_SECRET);
        });

        it('a system caller with no signed-in user (the in-process reader) is served the whole skill', async () => {
            const system = { isSystem: true };
            expect(mayReadSkillInstructions(system)).toBe(true);
            const items = [clone(DEAL_DESK)];
            expect(await createMetaListReadGate(chainSources(system), 'skill')(items)).toBe(items);
        });

        it('a signed-in caller is admitted only by a held capability, read as every gate arm reads it', () => {
            expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: 'manage_metadata' })).toBe(false);
            expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: ['setup.access'] })).toBe(false);
            expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: ['studio.access'] })).toBe(true);
            expect(mayReadSkillInstructions({ userId: 'u', systemPermissions: ['manage_metadata'] })).toBe(true);
        });
    });
});

// ── [#46075] Handler source is served to authors ──────────────────────────────
//
// An action is withheld from a caller for what that caller would be served of
// it, and its handler is not such a position (ADR-0106, amendment "an action's
// handler"): a script action whose code names a field the caller may not read
// is served to that caller and runs for them. The code itself (`body.source`)
// is served only to a caller who may author metadata, by the test a skill's
// `instructions` use; every other caller is served the action without it, on
// every read door that serves an object document, an action list or an action
// item. Driven through `RestServer`'s own route table, then through the two
// shared chains the runtime dispatcher calls.

describe('[#46075] handler source is served to authors', () => {
    const SETTLE_SOURCE = 'const due = ctx.record.bill - ctx.record.total;\nreturn { overdue: due > 0 };';
    const RERATE_SOURCE = 'const vendor = await ctx.api.object("vendor").findOne({ where: { rate: { $gt: 0 } } });\nreturn { ok: !!vendor };';
    const FLAG_SOURCE = 'return { flagged: true };';
    const scriptBody = (source: string) => ({ language: 'js', source, capabilities: ['data.read'], timeoutMs: 5000 });
    const servedBody = (source: string) => { const { source: _withheld, ...rest } = scriptBody(source); return rest; };

    const INVOICE = {
        name: 'invoice',
        label: 'Invoice',
        fields: { name: { type: 'text', label: 'Name' }, total: { type: 'number', label: 'Total' }, bill: { type: 'number', label: 'Cost' } },
        actions: [
            // Its handler names a field of this object.
            { name: 'settle', label: 'Settle', type: 'script', locations: ['record_header'], body: scriptBody(SETTLE_SOURCE) },
            // Its handler names a field of ANOTHER object.
            { name: 'rerate', label: 'Rerate', type: 'script', locations: ['record_header'], body: scriptBody(RERATE_SOURCE) },
            // It names the field where the caller would be served it: still withheld.
            { name: 'flag_due', label: 'Flag', type: 'script', visible: 'record.bill > 0', body: scriptBody(FLAG_SOURCE) },
            { name: 'open_help', label: 'Help', type: 'url', target: '/help' },
        ],
        _packageId: 'crm',
    };
    const VENDOR = { name: 'vendor', label: 'Vendor', fields: { name: { type: 'text' }, rate: { type: 'number' } }, _packageId: 'crm' };
    const SETTLE_NOW = { name: 'settle_now', label: 'Settle now', type: 'script', objectName: 'invoice', body: scriptBody(SETTLE_SOURCE), _packageId: 'crm' };
    const FLAG_NOW = { name: 'flag_now', label: 'Flag now', type: 'script', objectName: 'invoice', visible: 'record.bill > 0', body: scriptBody(FLAG_SOURCE), _packageId: 'crm' };
    // A hook and a job carry their handler the same way, and are served by the same rule.
    const GUARD_SOURCE = 'if (ctx.input.total < 0) throw new Error("A total is never negative");';
    const STAMP_SOURCE = 'record.total * 2';
    const NIGHTLY_SOURCE = 'const open = await ctx.api.object("invoice").find({ where: { total: { $gt: 0 } } });\nreturn { swept: open.length };';
    const GUARD_TOTAL = { name: 'guard_total', label: 'Guard total', object: 'invoice', events: ['beforeUpdate'], priority: 100, body: scriptBody(GUARD_SOURCE), _packageId: 'crm' };
    // An expression body is a body: one rule for every `body.source`.
    const STAMP_TOTAL = { name: 'stamp_total', label: 'Stamp total', object: 'invoice', events: ['beforeInsert'], body: { language: 'expression', source: STAMP_SOURCE }, _packageId: 'crm' };
    // A hook that names its code and carries none: nothing to withhold.
    const NAMED_HOOK = { name: 'named_hook', label: 'Named', object: 'invoice', events: ['afterInsert'], handler: 'registeredHandler', _packageId: 'crm' };
    const NIGHTLY = { name: 'nightly_sweep', label: 'Nightly sweep', schedule: { type: 'cron', expression: '0 1 * * *' }, enabled: true, body: scriptBody(NIGHTLY_SOURCE), _packageId: 'crm' };
    // [#47329] A flow's script steps, one of them inside a loop.
    const scriptStep = (id: string) => ({ id, type: 'script', label: id, config: { body: scriptBody(FLOW_SOURCE), outputVariable: id } });
    const FLOW_SOURCE = 'return ctx.input.total * 2;';
    const COUNT_TOTALS = {
        name: 'count_totals', label: 'Count totals', type: 'autolaunched', _packageId: 'crm', edges: [],
        nodes: [scriptStep('top'), { id: 'each', type: 'loop', label: 'Each', config: { collection: 'rows', body: { nodes: [scriptStep('nested')], edges: [] } } }],
    };
    const SOURCE_STORE: Record<string, any[]> = {
        object: [INVOICE, VENDOR], action: [SETTLE_NOW, FLAG_NOW], hook: [GUARD_TOTAL, STAMP_TOTAL, NAMED_HOOK], job: [NIGHTLY],
        flow: [COUNT_TOTALS],
    };
    const findSourced = (type: unknown, name: unknown): any => (SOURCE_STORE[singular(type)] ?? []).find((i) => i.name === name);
    const ALL_FIELDS: Record<string, string[]> = { invoice: ['name', 'total', 'bill'], vendor: ['name', 'rate'] };

    const SOURCE_CALLERS = {
        // Denied `invoice.bill` and `vendor.rate`.
        member: { ctx: { userId: 'u_member', systemPermissions: [] as string[] }, readable: { invoice: ['name', 'total'], vendor: ['name'] } as Record<string, string[]> },
        // Denied nothing, and no author.
        'member (reads every field)': { ctx: { userId: 'u_open', systemPermissions: [] as string[] }, readable: ALL_FIELDS },
        'setup-admin': { ctx: { userId: 'u_org_admin', systemPermissions: ['setup.access'] }, readable: ALL_FIELDS },
        studio: { ctx: { userId: 'u_studio', systemPermissions: ['studio.access'] }, readable: ALL_FIELDS },
        author: { ctx: { userId: 'u_author', systemPermissions: ['manage_metadata'] }, readable: ALL_FIELDS },
    } as const;
    type SourceCallerName = keyof typeof SOURCE_CALLERS;
    const AUTHORS: readonly SourceCallerName[] = ['studio', 'author'];
    const NON_AUTHORS: readonly SourceCallerName[] = ['member', 'member (reads every field)', 'setup-admin'];
    const EVERY_ACTION = ['settle', 'rerate', 'flag_due', 'open_help'];
    /** The object's actions each caller is shown: the one that reads `bill` in `visible` is withheld from the caller denied it. */
    const shownActions = (who: SourceCallerName): string[] => (who === 'member' ? ['settle', 'rerate', 'open_help'] : EVERY_ACTION);

    function setupSourced(first: SourceCallerName) {
        const state = { who: first };
        const protocol: any = {
            getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
            getMetaTypes: vi.fn().mockResolvedValue([]),
            getMetaItems: vi.fn(async ({ type }: any) => ({ type: singular(type), items: clone(SOURCE_STORE[singular(type)] ?? []) })),
            getMetaItem: vi.fn(async ({ type, name }: any) => {
                const found = findSourced(type, name);
                return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
            }),
            // The shared cache's read: it serves the UNGATED document.
            getMetaItemCached: vi.fn(async ({ type, name }: any) => ({
                data: clone(findSourced(type, name)),
                etag: { value: `etag-${singular(type)}-${name}`, weak: false },
            })),
            getMetaItemLayered: vi.fn(async ({ type, name }: any) => {
                const found = findSourced(type, name);
                const layer = () => (found ? clone(found) : null);
                return { type: singular(type), name, code: layer(), overlay: layer(), effective: layer() };
            }),
            resolveMetaItemAddress: vi.fn(({ segment }: any) => {
                if (segment === '_env') return { kind: 'environment' };
                if (segment === 'crm') return { kind: 'namespace', namespace: 'crm', packageId: 'crm' };
                return undefined;
            }),
            findData: vi.fn().mockResolvedValue([]),
        };
        const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
        rest.resolveExecCtx = async () => clone(SOURCE_CALLERS[state.who].ctx);
        rest.securityServiceProvider = async () => ({
            resolvePermissionSetNames: async () => [],
            getMetadataReadableFields: async (object: string) => SOURCE_CALLERS[state.who].readable[object],
        });
        rest.serviceExistsProvider = () => true;
        rest.metadataServiceProvider = async () => ({
            getPublished: async (type: string, name: string) => clone(findSourced(type, name)),
        });
        rest.registerRoutes();
        return { rest, protocol, as: (who: SourceCallerName) => { state.who = who; } };
    }

    async function driveItem(rest: any, type: string, name: string, suffix = '', query: Record<string, string> = {}, headers: Record<string, string> = {}) {
        const path = `${META}/:type/:name${suffix}`;
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!route) throw new Error(`GET ${path} is not registered`);
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}/${type}/${name}${suffix}`, params: { type, name }, query, body: {}, headers }, res);
        return res;
    }

    async function driveQualified(rest: any, type: string, ns: string, name: string) {
        const path = `${META}/:type/:ns/:name`;
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!route) throw new Error(`GET ${path} is not registered`);
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}/${type}/${ns}/${name}`, params: { type, ns, name }, query: {}, body: {}, headers: {} }, res);
        return res;
    }

    async function driveList(rest: any, type: string) {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `${META}/:type`);
        if (!route) throw new Error(`GET ${META}/:type is not registered`);
        const res = makeRes();
        await route.handler({ method: 'GET', path: `${META}/${type}`, params: { type }, query: {}, body: {}, headers: {} }, res);
        return res;
    }

    /** Every document named `name` that a door's answer carries, wherever its shape puts it. */
    function documentsNamed(body: any, name: string, marker: string): any[] {
        if (!body || typeof body !== 'object') return [];
        if (Array.isArray(body)) return body.flatMap((entry) => documentsNamed(entry, name, marker));
        const out: any[] = [];
        if (body.name === name && marker in body) out.push(body);
        for (const value of Object.values(body)) if (value && typeof value === 'object') out.push(...documentsNamed(value, name, marker));
        return out;
    }

    const SOURCES = [SETTLE_SOURCE, RERATE_SOURCE, FLAG_SOURCE, GUARD_SOURCE, STAMP_SOURCE, NIGHTLY_SOURCE];
    function expectNoSource(res: any) {
        for (const source of SOURCES) expect(text(res)).not.toContain(JSON.stringify(source).slice(1, -1));
        expect(text(res)).not.toContain('"source"');
    }

    /** What an object door owes `who`: the actions they are shown, each with or without its source, the rest of each as stored. */
    function expectObjectServed(res: any, who: SourceCallerName) {
        expect(res.statusCode).toBe(200);
        const documents = documentsNamed(res.body, 'invoice', 'fields');
        expect(documents.length).toBeGreaterThan(0);
        const author = AUTHORS.includes(who);
        for (const document of documents) {
            expect(document.actions.map((a: any) => a.name)).toEqual(shownActions(who));
            for (const action of document.actions) {
                const stored = INVOICE.actions.find((a) => a.name === action.name)!;
                if (!('body' in stored)) { expect(action).toEqual(stored); continue; }
                expect(action).toEqual(author ? stored : { ...stored, body: servedBody((stored as any).body.source) });
            }
        }
        if (!author) expectNoSource(res);
        // The caller denied the field is told nothing of it, in a handler or anywhere else.
        if (who === 'member') expect(text(res)).not.toContain('bill');
    }

    /** What an action door owes `who` for `settle_now`, whose handler names the field. */
    function expectActionServed(res: any, who: SourceCallerName) {
        expect(res.statusCode).toBe(200);
        const documents = documentsNamed(res.body, 'settle_now', 'objectName');
        expect(documents.length).toBeGreaterThan(0);
        const author = AUTHORS.includes(who);
        for (const document of documents) {
            expect(document).toMatchObject({ label: 'Settle now', type: 'script', objectName: 'invoice' });
            expect(document.body).toEqual(author ? scriptBody(SETTLE_SOURCE) : servedBody(SETTLE_SOURCE));
        }
        if (!author) expectNoSource(res);
        if (who === 'member') expect(text(res)).not.toContain('bill');
    }

    interface SourcedDoor { drive: (rest: any, type: string, name: string) => Promise<any> }
    const SOURCED_DOORS: Record<string, SourcedDoor> = {
        'plain (cached arm)': { drive: (rest, type, name) => driveItem(rest, type, name) },
        'plain (uncached arm)': { drive: (rest, type, name) => driveItem(rest, type, name, '', { package: 'crm' }) },
        'qualified, by namespace': { drive: (rest, type, name) => driveQualified(rest, type, 'crm', name) },
        'qualified, _env': { drive: (rest, type, name) => driveQualified(rest, type, '_env', name) },
        '/layers': { drive: (rest, type, name) => driveItem(rest, type, name, '/layers') },
        '?layers=true': { drive: (rest, type, name) => driveItem(rest, type, name, '', { layers: 'true' }) },
        '/published': { drive: (rest, type, name) => driveItem(rest, type, name, '/published') },
    };
    const EVERY_CALLER = [...NON_AUTHORS, ...AUTHORS];

    describe('the object document', () => {
        for (const who of EVERY_CALLER) {
            it(`GET /meta/object (the list) — ${who}`, async () => {
                expectObjectServed(await driveList(setupSourced(who).rest, 'object'), who);
            });
            for (const [doorName, door] of Object.entries(SOURCED_DOORS)) {
                it(`GET /meta/object/invoice — ${doorName} — ${who}`, async () => {
                    expectObjectServed(await door.drive(setupSourced(who).rest, 'object', 'invoice'), who);
                });
            }
        }

        it('?state=draft serves a draft reader who may not author (setup.access) the draft without the source', async () => {
            const { rest, protocol } = setupSourced('setup-admin');
            const res = await driveItem(rest, 'object', 'invoice', '', { state: 'draft' });
            expect(protocol.getMetaItem).toHaveBeenCalledWith(expect.objectContaining({ state: 'draft' }));
            expectObjectServed(res, 'setup-admin');
        });

        it('?state=draft serves the whole draft to an author, who saves back what it loads', async () => {
            expectObjectServed(await driveItem(setupSourced('author').rest, 'object', 'invoice', '', { state: 'draft' }), 'author');
        });
    });

    describe('the action list and the action item', () => {
        for (const who of EVERY_CALLER) {
            it(`GET /meta/action (the list) — ${who}`, async () => {
                const res = await driveList(setupSourced(who).rest, 'action');
                expectActionServed(res, who);
                // The one that reads the field in `visible` is in the list of everyone but the caller denied it.
                expect(documentsNamed(res.body, 'flag_now', 'objectName')).toHaveLength(who === 'member' ? 0 : 1);
            });
            for (const [doorName, door] of Object.entries(SOURCED_DOORS)) {
                it(`GET /meta/action/settle_now — ${doorName} — ${who}`, async () => {
                    expectActionServed(await door.drive(setupSourced(who).rest, 'action', 'settle_now'), who);
                });
            }
        }

        it('an action that reads the field in `visible` is still absent for the caller denied it, on both arms', async () => {
            for (const query of [{}, { package: 'crm' }] as Array<Record<string, string>>) {
                const res = await driveItem(setupSourced('member').rest, 'action', 'flag_now', '', query);
                expect(res.statusCode).toBe(404);
                expectNoSource(res);
                const open = await driveItem(setupSourced('member (reads every field)').rest, 'action', 'flag_now', '', query);
                expect(open.statusCode).toBe(200);
                expectNoSource(open);
            }
        });
    });

    describe('one validator is never shared by a caller served the source and one served without it', () => {
        for (const [type, name] of [['object', 'invoice'], ['action', 'settle_now'], ['hook', 'guard_total'], ['job', 'nightly_sweep'], ['flow', 'count_totals']] as const) {
            it(`${type}: the cached arm answers an author and a member who reads every field two validators, on one server`, async () => {
                const server = setupSourced('author');
                const author = await driveItem(server.rest, type, name);
                expect(server.protocol.getMetaItemCached).toHaveBeenCalled();
                expect(text(author)).toContain('"source"');
                server.as('member (reads every field)');
                const member = await driveItem(server.rest, type, name);
                expect(author.headers.ETag).toBeDefined();
                expect(member.headers.ETag).toBeDefined();
                expect(member.headers.ETag).not.toBe(author.headers.ETag);

                // The member revalidating with the author's validator is served a body without the source, never a 304 …
                const memberAgain = await driveItem(server.rest, type, name, '', {}, { 'if-none-match': author.headers.ETag });
                expect(memberAgain.statusCode).toBe(200);
                expectNoSource(memberAgain);
                // … and the author revalidating with the member's is served the source.
                server.as('author');
                const authorAgain = await driveItem(server.rest, type, name, '', {}, { 'if-none-match': member.headers.ETag });
                expect(authorAgain.statusCode).toBe(200);
                expect(text(authorAgain)).toContain('"source"');
                // Each one's own validator still answers them a 304.
                const authorOwn = await driveItem(server.rest, type, name, '', {}, { 'if-none-match': author.headers.ETag });
                expect(authorOwn.statusCode).toBe(304);
            });
        }
    });

    function sourcedChainSources(who: SourceCallerName) {
        return {
            resolveCaller: async () => clone(SOURCE_CALLERS[who].ctx),
            resolveSecurityService: async () => undefined,
            serviceProbe: () => undefined,
            listMetaItems: (type: string) => Promise.resolve({ items: clone(SOURCE_STORE[singular(type)] ?? []) }),
            requestLocale: () => undefined,
            translateList: async (_type: string, items: unknown) => items,
            translateEnvelope: async (answer: any, document: unknown) => ({ ...answer, item: document }),
            resolveEndpointMatcher: async () => undefined,
            notifyMissingEndpointMatcher: () => undefined,
            resolveObjectMasker: async () => async (object: string) => (AUTHORS.includes(who) || who === 'setup-admin'
                ? { kind: 'passthrough', reason: 'exempt' }
                : { kind: 'project', readable: new Set(SOURCE_CALLERS[who].readable[object] ?? []) }),
        } as any;
    }

    describe('the shared chains the runtime dispatcher calls (both transports)', () => {
        for (const type of ['object', 'action', 'hook', 'job', 'flow'] as const) {
            const name = { object: 'invoice', action: 'settle_now', hook: 'guard_total', job: 'nightly_sweep', flow: 'count_totals' }[type];
            it(`createMetaListAnswer, ${type}: no source for a non-author, the source for an author`, async () => {
                for (const who of EVERY_CALLER) {
                    const answer: any = await createMetaListAnswer(sourcedChainSources(who), { metaType: type, query: {}, previewDrafts: false })(
                        { type, items: clone(SOURCE_STORE[type]!) },
                    );
                    expect(answer.ok, who).toBe(true);
                    const served = JSON.stringify(answer.data);
                    expect(served.includes('"source"'), who).toBe(AUTHORS.includes(who));
                    expect(served.includes(`"${name}"`), who).toBe(true);
                }
            });

            it(`createMetaItemAnswer, ${type}: no source for a non-author, the source for an author`, async () => {
                for (const who of EVERY_CALLER) {
                    const maskPosture = await sourcedChainSources(who).resolveObjectMasker().then((mask: any) => mask('invoice'));
                    const answer: any = await createMetaItemAnswer(sourcedChainSources(who), {
                        metaType: type, name, policy: { arms: 'all', app: 'gate' } as const, maskPosture,
                    })({ item: clone(findSourced(type, name)) });
                    expect(answer.kind, who).toBe('serve');
                    const served = JSON.stringify(answer.envelope);
                    expect(served.includes('"source"'), who).toBe(AUTHORS.includes(who));
                    if (who === 'member') expect(served).not.toContain('bill');
                }
            });
        }

        it('only handler source is touched: an action with no body is served as it came', async () => {
            const help = INVOICE.actions[3]!;
            const listed = await createMetaListReadGate(sourcedChainSources('member'), 'action')([help]);
            expect(listed[0]).toBe(help);
        });
    });

    describe('[#47329] a flow: the source of its script steps is served to authors', () => {
        const { source: _text, ...withoutText } = scriptBody(FLOW_SOURCE);
        const expectFlow = (res: any, who: SourceCallerName) => {
            expect(res.statusCode).toBe(200);
            const documents = documentsNamed(res.body, 'count_totals', 'nodes');
            expect(documents.length).toBeGreaterThan(0);
            for (const { nodes: [top, each] } of documents) {
                for (const step of [top, each.config.body.nodes[0]]) {
                    expect(step.config.body).toEqual(AUTHORS.includes(who) ? scriptBody(FLOW_SOURCE) : withoutText);
                    expect(step.config.outputVariable).toBe(step.id);
                }
            }
            if (!AUTHORS.includes(who)) expectNoSource(res);
        };
        for (const who of EVERY_CALLER) {
            it(`GET /meta/flow (the list) — ${who}`, async () => expectFlow(await driveList(setupSourced(who).rest, 'flow'), who));
            for (const [doorName, door] of Object.entries(SOURCED_DOORS)) {
                it(`GET /meta/flow/count_totals — ${doorName} — ${who}`, async () => {
                    expectFlow(await door.drive(setupSourced(who).rest, 'flow', 'count_totals'), who);
                });
            }
        }
    });

    /** What a hook or a job door owes `who` for `stored`: every key as stored, its body with or without its text. */
    function expectHandlerServed(res: any, who: SourceCallerName, stored: any, marker: string) {
        expect(res.statusCode).toBe(200);
        const documents = documentsNamed(res.body, stored.name, marker);
        expect(documents.length).toBeGreaterThan(0);
        const author = AUTHORS.includes(who);
        const { source: _withheld, ...bodyWithoutText } = stored.body;
        for (const document of documents) {
            const { body, ...rest } = document;
            const { body: _storedBody, ...storedRest } = stored;
            expect(rest).toMatchObject(storedRest);
            expect(body).toEqual(author ? stored.body : bodyWithoutText);
        }
        if (!author) expectNoSource(res);
    }

    describe('a hook and a job: handler source is served to authors', () => {
        const HANDLERS = [
            ['hook', GUARD_TOTAL, 'events'],
            ['hook', STAMP_TOTAL, 'events'],
            ['job', NIGHTLY, 'schedule'],
        ] as const;

        for (const who of EVERY_CALLER) {
            for (const [type, stored, marker] of HANDLERS) {
                it(`GET /meta/${type} (the list), ${stored.name} — ${who}`, async () => {
                    expectHandlerServed(await driveList(setupSourced(who).rest, type), who, stored, marker);
                });
                for (const [doorName, door] of Object.entries(SOURCED_DOORS)) {
                    it(`GET /meta/${type}/${stored.name} — ${doorName} — ${who}`, async () => {
                        expectHandlerServed(await door.drive(setupSourced(who).rest, type, stored.name), who, stored, marker);
                    });
                }
            }

            it(`a hook that names its code and carries none is served as stored — ${who}`, async () => {
                const res = await driveItem(setupSourced(who).rest, 'hook', 'named_hook');
                expect(res.statusCode).toBe(200);
                expect(documentsNamed(res.body, 'named_hook', 'events')[0]).toMatchObject({ handler: 'registeredHandler', events: ['afterInsert'] });
            });
        }

        for (const [type, stored, marker] of HANDLERS) {
            it(`${type} ${stored.name}: ?state=draft serves a draft reader who may not author (setup.access) the draft without the source`, async () => {
                const { rest, protocol } = setupSourced('setup-admin');
                const res = await driveItem(rest, type, stored.name, '', { state: 'draft' });
                expect(protocol.getMetaItem).toHaveBeenCalledWith(expect.objectContaining({ state: 'draft' }));
                expectHandlerServed(res, 'setup-admin', stored, marker);
            });

            it(`${type} ${stored.name}: ?state=draft serves the whole draft to an author, who saves back what it loads`, async () => {
                expectHandlerServed(await driveItem(setupSourced('author').rest, type, stored.name, '', { state: 'draft' }), 'author', stored, marker);
            });
        }

        it('the list gate and the item gate serve the system the whole hook and the whole job, and never mutate what they were handed', async () => {
            const system = { ...sourcedChainSources('member'), resolveCaller: async () => ({ isSystem: true }) };
            for (const [type, stored] of HANDLERS) {
                const items = [clone(stored)];
                expect(await createMetaListReadGate(system, type)(items)).toBe(items);
                const whole = await createMetaItemReadGate(system, type, stored.name, items, { arms: 'all', app: 'gate' })(items[0]);
                expect(whole).toEqual({ kind: 'serve', document: items[0] });

                const listed = await createMetaListReadGate(sourcedChainSources('member'), type)(items);
                expect(JSON.stringify(listed)).not.toContain('"source"');
                expect(items[0]).toEqual(stored);
            }
        });
    });

    describe('regression: the store and the in-process reader keep the whole action', () => {
        it('a member read never mutates the stored document it was handed', async () => {
            const stored = clone(INVOICE);
            const verdict: any = await createMetaItemReadGate(sourcedChainSources('member'), 'object', 'invoice', [stored], { arms: 'all', app: 'gate' })(stored);
            expect(verdict.kind).toBe('serve');
            expect(JSON.stringify(verdict.document)).not.toContain('"source"');
            expect(stored).toEqual(INVOICE);

            const items = [clone(SETTLE_NOW)];
            const listed = await createMetaListReadGate(sourcedChainSources('member'), 'action')(items);
            expect(listed[0].body).toEqual(servedBody(SETTLE_SOURCE));
            expect(items[0]).toEqual(SETTLE_NOW);
        });

        it('a system caller with no signed-in user (the in-process reader) is served the whole document', async () => {
            const system = { ...sourcedChainSources('member'), resolveCaller: async () => ({ isSystem: true }) };
            const objects = [clone(INVOICE)];
            expect(await createMetaListReadGate(system, 'object')(objects)).toBe(objects);
            const actions = [clone(SETTLE_NOW)];
            expect(await createMetaListReadGate(system, 'action')(actions)).toBe(actions);
            const verdict = await createMetaItemReadGate(system, 'action', 'settle_now', actions, { arms: 'all', app: 'gate' })(actions[0]);
            expect(verdict).toEqual({ kind: 'serve', document: actions[0] });
        });
    });
});
