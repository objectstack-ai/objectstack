// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38644] A package copy under a new namespace renames its dashboards, pages
 * and reports, and every name that OPENS them follows: an app's navigation
 * `dashboardName` / `pageName` / `reportName` and a translation's
 * `dashboards` / `pages` / `reports` keys name the COPY's items, and a
 * dashboard header action's `actionUrl` beside `actionType: 'flow'` names the
 * copy's flow — through both copy doors, the unmanaged import's
 * `targetNamespace` (ADR-0131 D6) and `duplicatePackage` (ADR-0070 D4), which
 * share the one rename engine (`package-namespace-rename.ts`).
 *
 * Before the fix the rename's site map was two hand-kept nouns (`object`,
 * `flow`), so the copy's menu opened the SOURCE's dashboard and its labels
 * translated the source's items. The site map is now the derived index
 * (`REFERENCE_SITES`) whole; the first describe pins that against the index
 * itself, so a site a later derivation adds is renamed too.
 *
 * The harness (`makeEngine`, `crmBody`) is copied from
 * `package-namespace-rename-flow-refs-38595.test.ts`: a stub engine that keeps
 * real rows, so the REAL save door and the REAL copy doors run against it.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';
import { REFERENCE_SITES } from './reference-sites.js';
import { planNamespaceRename } from './package-namespace-rename.js';

type Row = Record<string, any>;

/** Equality, `null` and `$in`; any other operator is refused, so a matcher that ignored one cannot prove anything. */
function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    for (const [key, want] of Object.entries(where)) {
        if (want === undefined) continue;
        if (key.startsWith('$')) throw new Error(`stub engine: unsupported operator ${key}`);
        const have = row[key] ?? null;
        if (want !== null && typeof want === 'object' && !Array.isArray(want)) {
            const ops = Object.keys(want);
            if (ops.length !== 1 || ops[0] !== '$in') throw new Error(`stub engine: unsupported operator ${ops.join(',')}`);
            if (!(want as { $in: unknown[] }).$in.includes(have)) return false;
            continue;
        }
        if (have !== want) return false;
    }
    return true;
}

/** A stub engine that keeps rows, and a registry that keeps packages and namespaces. */
function makeEngine() {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    let nextId = 0;
    const packages = new Map<string, any>();
    const namespaces = new Map<string, Set<string>>();
    const engine: any = {
        async syncObjectSchema() {},
        async dropObjectSchema() {},
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = table(t).filter((r) => matches(r, q?.where));
            return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        async insert(t: string, data: Row | Row[]): Promise<Row | Row[]> {
            const one = (record: Row) => {
                nextId += 1;
                const row = { id: `r_${nextId}`, ...record };
                table(t).push(row);
                return { ...row };
            };
            return Array.isArray(data) ? data.map(one) : one(data);
        },
        async update(t: string, data: Row, q?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, q);
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const hit = table(t).filter((r) => matches(r, where));
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(t: string, q?: Record<string, unknown>) {
            assertEngineDeleteDispatch(q);
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const keep = table(t).filter((r) => !matches(r, where));
            const deleted = table(t).length - keep.length;
            tables.set(t, keep);
            return { deleted };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getObject: () => undefined,
            getArtifactItem: () => undefined,
            getPackage: (id: string) => packages.get(id),
            installPackage: (manifest: any) => {
                const pkg = { manifest, status: 'installed', enabled: true };
                packages.set(manifest.id, pkg);
                if (manifest.namespace) {
                    if (!namespaces.has(manifest.namespace)) namespaces.set(manifest.namespace, new Set());
                    namespaces.get(manifest.namespace)!.add(manifest.id);
                }
                return pkg;
            },
            uninstallPackage: (id: string) => {
                const pkg = packages.get(id);
                packages.delete(id);
                if (pkg?.manifest?.namespace) namespaces.get(pkg.manifest.namespace)?.delete(id);
            },
            getNamespaceOwners: (ns: string) => [...(namespaces.get(ns) ?? [])],
        },
    };
    return { engine, table };
}

/** A protocol whose automation engine holds `engineFlows`. */
function makeProtocol(engineFlows: readonly string[] = ['other_flow']) {
    const harness = makeEngine();
    const services = new Map<string, unknown>([['automation', { listFlows: async () => [...engineFlows] }]]);
    const protocol = new ObjectStackProtocolImplementation(harness.engine, () => services as Map<string, any>) as any;
    return { ...harness, protocol };
}

const ENV_KEYS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_METADATA_WRITABLE'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    for (const k of ENV_KEYS) delete process.env[k];
    resetEnvWritableMetadataTypes();
});
afterEach(() => {
    for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
    resetEnvWritableMetadataTypes();
});

/** A flow with one start node. */
const flow = (name: string) => ({
    name,
    label: name,
    type: 'autolaunched',
    status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }],
    edges: [],
});

/**
 * The package the card names: an app whose menu opens a dashboard, a page and
 * a report of the package — and, as the CONTROL, a dashboard the package does
 * not hold — a translation naming the same three plus the control, and a
 * dashboard whose header runs a package flow (with a `url` action beside it
 * spelling the flow's name, the CONTROL for the executor).
 */
function crmBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'com.example.crm',
        namespace: 'crm',
        version: '4.0.0',
        type: 'app',
        name: 'CRM',
        scope: 'cloud',
        objects: [{
            name: 'crm_lead',
            label: 'Lead',
            sharingModel: 'private',
            fields: { title: { type: 'text', label: 'Title' }, amount: { type: 'number', label: 'Amount' } },
        }],
        flows: [flow('crm_child')],
        datasets: [{
            name: 'crm_lead_metrics',
            label: 'Lead Metrics',
            object: 'crm_lead',
            dimensions: [{ name: 'by_title', label: 'Title', field: 'title', type: 'string' }],
            measures: [{ name: 'amount_sum', label: 'Amount', aggregate: 'sum', field: 'amount' }],
        }],
        dashboards: [{
            name: 'crm_sales',
            label: 'Sales',
            header: {
                actions: [
                    { label: 'Run child', actionType: 'flow', actionUrl: 'crm_child' },
                    // CONTROL: the same name on a `url` action is an in-app path, never a flow.
                    { label: 'Open child', actionType: 'url', actionUrl: '/crm_child' },
                ],
            },
            widgets: [],
        }],
        pages: [{
            name: 'crm_home',
            label: 'Home',
            type: 'app',
            regions: [{ name: 'main', components: [] }],
        }],
        reports: [{ name: 'crm_pipeline', label: 'Pipeline', dataset: 'crm_lead_metrics', values: ['amount_sum'] }],
        apps: [{
            name: 'crm_app',
            label: 'CRM',
            navigation: [
                { id: 'nav_sales', type: 'dashboard', dashboardName: 'crm_sales', label: 'Sales' },
                { id: 'nav_home', type: 'page', pageName: 'crm_home', label: 'Home' },
                { id: 'nav_pipeline', type: 'report', reportName: 'crm_pipeline', label: 'Pipeline' },
                // CONTROL: a dashboard this package does not hold keeps its name.
                { id: 'nav_other', type: 'dashboard', dashboardName: 'crm_elsewhere', label: 'Elsewhere' },
            ],
        }],
        translations: [{
            'zh-CN': {
                dashboards: { crm_sales: { label: '销售' }, crm_elsewhere: { label: '别处' } },
                pages: { crm_home: { label: '首页' } },
                reports: { crm_pipeline: { label: '管道' } },
            },
        }],
        i18n: { defaultLocale: 'en' },
        ...extra,
    };
}

/** Every active row of one package: `type/name` → its stored body. */
const itemsOf = (table: (name: string) => Row[], packageId: string): Record<string, any> => Object.fromEntries(
    table('sys_metadata')
        .filter((r) => r.package_id === packageId && r.state === 'active')
        .map((r) => [`${r.type}/${r.name}`, typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
);

/** The navigation item of the stored app with `id`. */
const navOf = (app: any, id: string) => app?.navigation?.find((n: any) => n?.id === id);

/** The one translation bundle of a stored package, by its locale's data. */
const bundleOf = (items: Record<string, any>) => {
    const keys = Object.keys(items).filter((k) => k.startsWith('translation/'));
    expect(keys).toHaveLength(1);
    const body = items[keys[0]!];
    return body?.['zh-CN'] ?? body?.data ?? body;
};

/** The assertions both doors owe, on the copy stored as `packageId`. */
function expectOpeningSitesFollow(table: (name: string) => Row[], packageId: string): void {
    const copy = itemsOf(table, packageId);
    // The rows themselves were always renamed.
    expect(copy['dashboard/crm2_sales']).toBeDefined();
    expect(copy['page/crm2_home']).toBeDefined();
    expect(copy['report/crm2_pipeline']).toBeDefined();
    const app = copy['app/crm2_app'];
    // One pin per navigation site.
    expect(navOf(app, 'nav_sales').dashboardName).toBe('crm2_sales');
    expect(navOf(app, 'nav_home').pageName).toBe('crm2_home');
    expect(navOf(app, 'nav_pipeline').reportName).toBe('crm2_pipeline');
    // CONTROL: a dashboard the copy does not rename keeps its name.
    expect(navOf(app, 'nav_other').dashboardName).toBe('crm_elsewhere');
    // One pin per translation site; the control key stays.
    const bundle = bundleOf(copy);
    expect(Object.keys(bundle.dashboards).sort()).toEqual(['crm2_sales', 'crm_elsewhere']);
    expect(Object.keys(bundle.pages)).toEqual(['crm2_home']);
    expect(Object.keys(bundle.reports)).toEqual(['crm2_pipeline']);
    // The header action runs the copy's flow; the `url` action's path is left as written.
    const actions = copy['dashboard/crm2_sales'].header.actions;
    expect(actions[0]).toMatchObject({ actionType: 'flow', actionUrl: 'crm2_child' });
    expect(actions[1]).toMatchObject({ actionType: 'url', actionUrl: '/crm_child' });
    // The report's dataset is a site of the index too, and follows the copy's dataset.
    expect(copy['report/crm2_pipeline'].dataset).toBe('crm2_lead_metrics');
}

describe('the rename\'s site map is the derived reference index, every target of it (#38644)', () => {
    const unanswerable = new Set(REFERENCE_SITES.unanswerableTargetTypes);

    // [#38945] One property names two target types: `pages` (a translation's keys name pages, a book
    // group's list names docs). It resolves by the copied item's own type, so each source type that holds
    // it must give it exactly ONE target; a new ambiguity turns this red and is argued here.
    const targetsOf = new Map<string, Set<string>>();
    for (const [target, sites] of REFERENCE_SITES.byTarget) {
        for (const { property } of sites) targetsOf.set(property, (targetsOf.get(property) ?? new Set()).add(target));
    }
    const ambiguousProperties = new Set([...targetsOf].filter(([, targets]) => targets.size > 1).map(([property]) => property));
    // [#44489] A property whose target its producer declares is a site for the declaring type alone.
    const declaredProperties = new Set([...REFERENCE_SITES.byTarget.values()].flat().filter((s) => s.declared).map((s) => s.property));
    /** The source type a case's holder takes: any type for a one-target property, the site's own type for an ambiguous or declared one. */
    const holderTypeOf = (target: string, property: string): string =>
        ambiguousProperties.has(property) || declaredProperties.has(property)
            ? (REFERENCE_SITES.byTarget.get(target) ?? []).find((s) => s.property === property)!.fromType
            : 'note';

    it('the one property the index names under two target types is `pages`, and each source type gives it one', () => {
        const ambiguous = [...targetsOf].filter(([, targets]) => targets.size > 1).map(([property, targets]) => `${property}: ${[...targets].sort().join(', ')}`);
        expect(ambiguous).toEqual(['pages: doc, page']);
        const perType = new Map<string, Set<string>>();
        for (const [target, sites] of REFERENCE_SITES.byTarget) {
            for (const { fromType, property } of sites) {
                if (property === 'pages') perType.set(fromType, (perType.get(fromType) ?? new Set()).add(target));
            }
        }
        expect(Object.fromEntries([...perType].map(([t, targets]) => [t, [...targets]]))).toEqual({ book: ['doc'], translation: ['page'] });
    });

    it('the index answers the card\'s sites', () => {
        const has = (target: string, fromType: string, property: string) =>
            (REFERENCE_SITES.byTarget.get(target) ?? []).some((s) => s.fromType === fromType && s.property === property);
        expect(has('dashboard', 'app', 'dashboardName')).toBe(true);
        expect(has('page', 'app', 'pageName')).toBe(true);
        expect(has('report', 'app', 'reportName')).toBe(true);
        expect(has('dashboard', 'translation', 'dashboards')).toBe(true);
        expect(has('page', 'translation', 'pages')).toBe(true);
        expect(has('report', 'translation', 'reports')).toBe(true);
    });

    // Every (target, property) the index answers, outside the unanswerable targets: a value naming
    // an item of that type the copy renames takes the copy name, and a name it does not rename stays.
    const cases = [...REFERENCE_SITES.byTarget]
        .filter(([target]) => !unanswerable.has(target))
        .flatMap(([target, sites]) => [...new Set(sites.map((s) => s.property))].map((property) => [target, property] as const));

    it.each(cases)('target `%s`, property `%s`: a renamed item\'s name follows the copy, an unrenamed one stays', (target, property) => {
        const holder = holderTypeOf(target, property);
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm',
            sourceNamespace: 'crm',
            targetNamespace: 'crm2',
            items: [{ type: target, name: 'crm_x', body: {} }, { type: holder, name: 'crm_holder', body: {} }],
            retryVerb: 'duplicate',
        });
        const outcome = rename.rewrite(holder, 'crm_holder', { [property]: 'crm_x', control: { [property]: 'crm_not_in_package' } });
        expect(outcome).toEqual({ item: { [property]: 'crm2_x', control: { [property]: 'crm_not_in_package' }, name: 'crm2_holder' } });
    });

    it('CONTROL: a target the index cannot answer by key (`field`) is not a rename site — an object\'s own `fields` keys stay', () => {
        expect(unanswerable.has('field')).toBe(true);
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'crm2',
            items: [{ type: 'object', name: 'crm_lead', body: { fields: { crm_x: { type: 'text' } } } }, { type: 'field', name: 'crm_x', body: {} }],
            retryVerb: 'duplicate',
        });
        const outcome = rename.rewrite('object', 'crm_lead', { name: 'crm_lead', fields: { crm_x: { type: 'text' } } });
        expect(outcome).toEqual({ item: { name: 'crm2_lead', fields: { crm_x: { type: 'text' } } } });
    });

    it('a renamed key meeting a key the item already holds at a new site is REFUSED, never merged', () => {
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'crm2',
            items: [{ type: 'dashboard', name: 'crm_sales', body: {} }, { type: 'translation', name: 'crm_zh_cn', body: {} }],
            retryVerb: 'duplicate',
        });
        const outcome = rename.rewrite('translation', 'crm_zh_cn', {
            dashboards: { crm_sales: { label: 'Source' }, crm2_sales: { label: 'Already there' } },
        });
        expect(outcome).toHaveProperty('refusal');
        const refusal = (outcome as { refusal: string }).refusal;
        expect(refusal).toContain("`dashboards` key 'crm_sales' follows the copied dashboard to 'crm2_sales'");
    });

    it('a dashboard header action\'s `actionUrl` beside `actionType: \'flow\'` follows the flow; beside another executor it stays', () => {
        const rename = planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'crm2',
            items: [{ type: 'flow', name: 'crm_child', body: {} }, { type: 'dashboard', name: 'crm_sales', body: {} }],
            retryVerb: 'duplicate',
        });
        const outcome = rename.rewrite('dashboard', 'crm_sales', {
            header: { actions: [
                { label: 'Run', actionType: 'flow', actionUrl: 'crm_child' },
                { label: 'Script', actionType: 'script', actionUrl: 'crm_child' },
            ] },
        }) as { item: any };
        expect(outcome.item.header.actions.map((a: any) => a.actionUrl)).toEqual(['crm2_child', 'crm_child']);
    });
});

describe('importUnmanagedPackage with `targetNamespace` — the copy opens and translates its own items (#38644)', () => {
    it('the app\'s navigation, the translation keys and the header action name the copy\'s items', async () => {
        const { protocol, table } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: crmBody(), targetNamespace: 'crm2' });
        expect(result.failed ?? []).toEqual([]);
        expectOpeningSitesFollow(table, 'com.example.crm-copy');
    });

    it('REFUSED, never merged: a translation keyed by both a dashboard and its copy name refuses the whole import', async () => {
        const { protocol, table } = makeProtocol();
        const manifest = crmBody({
            translations: [{ 'zh-CN': { dashboards: { crm_sales: { label: '销售' }, crm2_sales: { label: '已有' } } } }],
        });
        await expect(protocol.importUnmanagedPackage({ manifest, targetNamespace: 'crm2' }))
            .rejects.toMatchObject({ message: expect.stringContaining("follows the copied dashboard to 'crm2_sales'") });
        expect(itemsOf(table, 'com.example.crm-copy')).toEqual({});
    });
});

describe('duplicatePackage — the same opening sites follow the copy, the source staying installed (#38644)', () => {
    it('the duplicate\'s app opens and translates the copy\'s items; the source still opens its own', async () => {
        const { protocol, table } = makeProtocol(['other_flow', 'crm_child']);
        const src = await protocol.importUnmanagedPackage({ manifest: crmBody(), targetPackageId: 'com.example.crm-base' });
        expect(src.failed ?? []).toEqual([]);
        const duplicated = await protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });
        expect(duplicated.failed).toEqual([]);
        expectOpeningSitesFollow(table, 'com.example.crm2');
        // The source is untouched.
        const source = itemsOf(table, 'com.example.crm-base');
        expect(navOf(source['app/crm_app'], 'nav_sales').dashboardName).toBe('crm_sales');
        expect(source['dashboard/crm_sales'].header.actions[0].actionUrl).toBe('crm_child');
    });

    it('parity: the duplicate and the import into the same namespace store identical apps, dashboards and translations', async () => {
        const viaDuplicate = makeProtocol(['other_flow', 'crm_child']);
        await viaDuplicate.protocol.importUnmanagedPackage({ manifest: crmBody(), targetPackageId: 'com.example.crm-base' });
        await viaDuplicate.protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });
        const viaImport = makeProtocol();
        await viaImport.protocol.importUnmanagedPackage({ manifest: crmBody(), targetPackageId: 'com.example.crm2', targetNamespace: 'crm2' });
        const pick = (items: Record<string, any>) => Object.fromEntries(
            Object.entries(items).filter(([k]) => /^(app|dashboard|page|report|translation)\//.test(k)),
        );
        expect(pick(itemsOf(viaDuplicate.table, 'com.example.crm2'))).toEqual(pick(itemsOf(viaImport.table, 'com.example.crm2')));
    });

    it('REFUSED, never merged: the duplicate reports a translation keyed by both a dashboard and its copy name in failed[]', async () => {
        const { protocol, table } = makeProtocol(['other_flow', 'crm_child']);
        const manifest = crmBody({
            translations: [{ 'zh-CN': { dashboards: { crm_sales: { label: '销售' }, crm2_sales: { label: '已有' } } } }],
        });
        await protocol.importUnmanagedPackage({ manifest, targetPackageId: 'com.example.crm-base' });
        const duplicated = await protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });
        const failed = duplicated.failed.filter((f: { type: string }) => f.type === 'translation');
        expect(failed).toHaveLength(1);
        expect(failed[0].error).toContain("follows the copied dashboard to 'crm2_sales'");
        expect(Object.keys(itemsOf(table, 'com.example.crm2')).filter((k) => k.startsWith('translation/'))).toEqual([]);
    });
});
