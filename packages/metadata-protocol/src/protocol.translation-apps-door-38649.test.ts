// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38649 — the metadata save and publish door judges a translation's `apps` keys.
 *
 * Before: `saveMetaItem` of a `translation` item naming a removed
 * `apps.APP.navigation.ID` key answered with no word, because the gate's
 * snapshot carried no apps (#38623 left the family unjudged on purpose), while
 * `os validate` refused the same key (`translation-target-unknown`).
 *
 * After: on a translation write the gate reads the apps the environment serves
 * (registry plus stored rows, each given its navigation contributions by the
 * registry's own fold, as `GET /meta/app` serves them) and the same save
 * answers with the finding on its `advisories`, at `warning`. Never a 422.
 *
 * Harness: the real repository write path over a stub engine — the shape of
 * `protocol.translation-target-door-38623.test.ts` — plus the batch collector
 * and the pure gate for the publish batch's own app drafts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
} from '@objectstack/metadata-core';
// The protocol module reaches a dynamic `import('@objectstack/lint')` (metadata diagnostics): pay its load at collection.
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { collectBatchPendingDeclarations } from './protocol-publish-batch.js';
import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
}

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;

const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

/** [#38174] A save of a new item names an installed writable package (ADR-0070 D1). */
const TEST_PKG = 'test_pkg';

const LIVE_OBJECTS = [{ name: 'crm_lead', fields: { name: { type: 'text' } } }];

/** The app as the registry holds it: its own navigation only. */
const REGISTERED_CRM_APP = {
    name: 'crm',
    label: 'CRM',
    navigation: [
        { id: 'nav_leads', type: 'object', objectName: 'crm_lead', label: 'Leads' },
        { id: 'grp_reports', type: 'group', label: 'Reports', children: [] },
    ],
};

/** An item another package contributes into `crm`, folded in on every read. */
const CONTRIBUTED_ITEM = { id: 'nav_contributed', type: 'url', url: '/x', label: 'Contributed' };

function makeProtocol() {
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        let t = tables.get(table);
        if (!t) tables.set(table, (t = new Map()));
        return t;
    };
    let nextId = 0;
    const findRow = (table: string, w: Record<string, unknown>): { key: string; row: Row } | null => {
        for (const [k, r] of tableOf(table)) {
            if (w.id !== undefined) {
                if (r.id === w.id) return { key: k, row: r };
                continue;
            }
            if (w.type !== undefined && !whereValueMatches(r.type, w.type)) continue;
            if (w.name !== undefined && r.name !== w.name) continue;
            if (w.organization_id !== undefined && r.organization_id !== w.organization_id) continue;
            if (w.state !== undefined && r.state !== w.state) continue;
            return { key: k, row: r };
        }
        return null;
    };
    const listedTypes: string[] = [];
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return findRow(table, opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where: Record<string, unknown>; limit?: number }) {
            const rows = Array.from(tableOf(table).values()).filter((r) =>
                Object.entries(opts.where ?? {}).every(([key, want]) =>
                    want === undefined || whereValueMatches((r as unknown as Record<string, unknown>)[key], want)));
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            tableOf(table).set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(table, opts.where);
            if (!found) return { id: null };
            tableOf(table).set(found.key, { ...found.row, ...(data as any) });
            return { id: found.row.id };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(table, opts.where);
            if (!found) return { deleted: 0 };
            tableOf(table).delete(found.key);
            return { deleted: 1 };
        },
        async syncObjectSchema() {
            return true;
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            listItems: (type: string) => {
                listedTypes.push(type);
                return type === 'object' ? LIVE_OBJECTS : type === 'app' ? [REGISTERED_CRM_APP] : [];
            },
            // The registry's read-time fold (ADR-0029 D7): a clone carrying the contributed item.
            applyNavContributions: (app: any) =>
                app?.name === 'crm' ? { ...app, navigation: [...app.navigation, CONTRIBUTED_ITEM] } : app,
            getItem: () => undefined,
            // [#38174] the installed writable package a create names (ADR-0070 D1).
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');
    const activeTranslations = () =>
        Array.from(tableOf('sys_metadata').values()).filter((r) => r.type === 'translation' && r.state === 'active');
    return { protocol: protocol as any, activeTranslations, listedTypes };
}

const saveTranslation = (protocol: any, name: string, groups: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    protocol.saveMetaItem({ type: 'translation', name, packageId: TEST_PKG, item: { name, locale: 'zh-CN', ...groups }, ...extra });

const REMOVED_NAV = { apps: { crm: { navigation: { nav_leads: { label: '线索' }, nav_zzz_gone: { label: '旧菜单' } } } } };
const LIVE_NAV = {
    apps: {
        crm: {
            label: '客户关系',
            navigation: { nav_leads: { label: '线索' }, grp_reports: { label: '报表' }, nav_contributed: { label: '贡献' } },
        },
    },
};

const advisoryPaths = (result: any) =>
    (result.advisories ?? [])
        .filter((a: any) => a.rule === 'translation-target-unknown')
        .map((a: any) => a.path);

describe('the metadata door judges a translation\'s apps keys against the served apps (#38649)', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        warn.mockRestore();
    });

    it('⭐ LIT — an active save naming a removed navigation key succeeds and answers with one advisory', async () => {
        const { protocol, activeTranslations } = makeProtocol();
        const result = await saveTranslation(protocol, 'zh_cn', REMOVED_NAV);

        expect(result.success).toBe(true);
        expect(advisoryPaths(result)).toEqual(['translations[0].apps.crm.navigation.nav_zzz_gone']);
        expect(result.advisories.find((a: any) => a.rule === 'translation-target-unknown').severity).toBe('warning');
        // Never a refusal: the item landed.
        expect(activeTranslations().map((r) => r.name)).toEqual(['zh_cn']);
    });

    it('⭐ LIT — publishing a draft naming a removed navigation key answers with the advisory', async () => {
        const { protocol, activeTranslations } = makeProtocol();
        const draft = await saveTranslation(protocol, 'zh_cn', REMOVED_NAV, { mode: 'draft' });
        // D1: a draft is never gated.
        expect(advisoryPaths(draft)).toEqual([]);

        const published = await protocol.publishMetaItem({ type: 'translation', name: 'zh_cn' });
        expect(published.success).toBe(true);
        expect(advisoryPaths(published)).toEqual(['translations[0].apps.crm.navigation.nav_zzz_gone']);
        expect(activeTranslations().map((r) => r.name)).toEqual(['zh_cn']);
    });

    it('⭐ LIT — an app the environment does not serve answers with the advisory', async () => {
        const { protocol } = makeProtocol();
        const result = await saveTranslation(protocol, 'zh_cn', { apps: { studio: { label: '工作室' } } });
        expect(result.success).toBe(true);
        expect(advisoryPaths(result)).toEqual(['translations[0].apps.studio']);
    });

    it('DARK — live keys, a contributed item among them, answer with none', async () => {
        const { protocol } = makeProtocol();
        const result = await saveTranslation(protocol, 'zh_cn', LIVE_NAV);
        expect(result.success).toBe(true);
        expect(result.advisories ?? []).toEqual([]);
    });

    it('cost — the apps are listed on a translation write, and on no other write type', async () => {
        const { protocol, listedTypes } = makeProtocol();
        await protocol.saveMetaItem({
            type: 'permission',
            name: 'sales_rep',
            packageId: TEST_PKG,
            item: { name: 'sales_rep', label: 'Sales Rep', objects: {} },
        });
        expect(listedTypes).not.toContain('app');

        await saveTranslation(protocol, 'zh_cn', LIVE_NAV);
        expect(listedTypes.filter((t) => t === 'app')).toEqual(['app']);
    });
});

describe('a publish batch judges a translation against the app drafts beside it (#38649)', () => {
    const NEW_APP = { name: 'fresh_app', label: 'Fresh', navigation: [{ id: 'nav_home', type: 'url', url: '/', label: 'Home' }] };
    const translationBody = { name: 'zh_cn', locale: 'zh-CN', apps: { fresh_app: { navigation: { nav_home: { label: '首页' } } } } };
    const judge = (pending?: Record<string, unknown>) =>
        evaluateRuntimeAuthoringGate({
            type: 'translation',
            name: 'zh_cn',
            state: 'active',
            body: translationBody,
            objects: LIVE_OBJECTS,
            servedApps: [REGISTERED_CRM_APP],
            ...(pending !== undefined ? { pending } : {}),
        });

    it('⭐ LIT — the app published in the same batch resolves; without it the key is an advisory', () => {
        expect(judge().advisories.map((a: any) => a.path)).toEqual(['translations[0].apps.fresh_app']);
        expect(judge({ apps: [NEW_APP] }).advisories).toEqual([]);
        expect(judge({ apps: [NEW_APP] }).error).toBeNull();
    });

    const collect = (drafts: Array<{ type: string; name: string }>) => {
        const reads: string[] = [];
        const host = {
            getOverlayRepo: () => ({
                get: async (ref: { type: string; name: string }) => {
                    reads.push(`${ref.type}:${ref.name}`);
                    return { body: ref.type === 'app' ? NEW_APP : { name: ref.name } };
                },
            }),
            warnClosureReadUnavailable: () => {},
        } as unknown as ThisParameterType<typeof collectBatchPendingDeclarations>;
        return collectBatchPendingDeclarations.call(host, drafts).then((pending) => ({ pending, reads }));
    };

    it('the batch collects its app drafts when it carries a translation draft', async () => {
        const { pending, reads } = await collect([{ type: 'app', name: 'fresh_app' }, { type: 'translation', name: 'zh_cn' }]);
        expect(reads).toEqual(['app:fresh_app']);
        expect(pending?.apps).toEqual([NEW_APP]);
    });

    it('cost — a batch with no translation draft reads no app draft', async () => {
        const { pending, reads } = await collect([{ type: 'app', name: 'fresh_app' }, { type: 'view', name: 'v' }]);
        expect(reads).toEqual([]);
        expect(pending).toBeUndefined();
    });
});
