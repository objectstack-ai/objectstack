// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppPlugin } from './app-plugin';
import { appDefaultSeedLocale, resolveSeedLocaleForLoad } from './seed-locale';
import { SeedLoaderService } from './seed-loader';
import { mergeSeedDatasets } from './seed-datasets';
import { SeedLoaderRequestSchema } from '@objectstack/spec/data';
// The source reaches `@objectstack/metadata` lazily (app-plugin.ts); pay its first load during collection.
import '@objectstack/metadata';
import type { PluginContext } from '@objectstack/core';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';

/**
 * `Seed.locale`'s PRODUCER (#16595) — the half `#16510` / PR #16592 deliberately
 * left out of its own file surface.
 *
 * The consumer landed complete: `SeedLoaderService` reads `Seed.locale`, filters
 * on `SeedLoaderConfig.locale`, composes the axis with `env` by conjunction, and
 * `seed-loader-locale-scope.test.ts` pins every one of those outcomes. None of
 * that made authoring `locale` do anything, because the second input the effect
 * depends on — `config.locale` — had no supplier: every first-party call site
 * built its request without one, so `filterByLocale` returned its input on its
 * first line and `dataset.locale` was never read at all.
 *
 * ⭐ That is the EXACT shape `Seed.env` spent releases in (framework#4704,
 * ledgered as `packages/spec/liveness/seed.json`'s specimen for the `producer`
 * field, #4837), and it is why the assertions below are written against ROWS
 * REACHING THE ENGINE rather than against the request object. A test that
 * asserted "the config carries a locale" would be green on a build where the
 * loader ignored it, which is the failure this whole family exists to catch:
 * a green suite is not evidence an axis bites.
 *
 * The three call sites this pins are the three request builders in
 * `app-plugin.ts` — inline boot seed, per-org replayer, dev hot-reload seeder.
 * They are NOT all six that build a `SeedLoaderRequest` in this repo; the other
 * three (package apply, draft publish, marketplace install) are publish/install
 * -time paths in other declared file surfaces, and the ledger row records that
 * split rather than claiming it away.
 *
 * ⛔ Not housed in `seed-loader.test.ts` — the natural home, then held by the change that landed as commit 854639b31.
 */

/**
 * A read/insert-only engine double. It deliberately declares NEITHER `delete`
 * NOR `update`: the seeds below are `upsert` into an empty store, so both
 * dispatch verbs are unreachable, and `check:engine-double-contract`'s two
 * slices are keyed on exactly those members. `findOne` still routes through the
 * real producer-side predicate, as every double in this repo does.
 */
function createEngine() {
    const store: Record<string, any[]> = {};
    let idCounter = 0;

    const engine = {
        find: vi.fn(async (objectName: string, query?: any) => {
            let records = store[objectName] || [];
            if (query?.where) {
                records = records.filter((r) =>
                    Object.entries(query.where).every(([k, v]) => {
                        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
                        return r[k] === v;
                    }),
                );
            }
            if (typeof query?.limit === 'number') records = records.slice(0, query.limit);
            return records;
        }),
        findOne: vi.fn(async (object: string, query?: EngineFindOneQueryInput) => {
            assertEngineFindOnePredicate(object, query);
            return null;
        }),
        insert: vi.fn(async (objectName: string, data: any) => {
            if (!store[objectName]) store[objectName] = [];
            if (Array.isArray(data)) {
                const records = data.map((d) => ({ id: `gen-${++idCounter}`, ...d }));
                store[objectName].push(...records);
                return records;
            }
            const record = { id: `gen-${++idCounter}`, ...data };
            store[objectName].push(record);
            return record;
        }),
        count: vi.fn(async (objectName: string) => (store[objectName] || []).length),
        aggregate: vi.fn(async () => []),
    } as unknown as IDataEngine;

    return { engine, store };
}

function createMetadata(): IMetadataService {
    const objects: Record<string, any> = {
        account: { name: 'account', fields: { name: { type: 'text' } } },
        plan_zh: { name: 'plan_zh', fields: { name: { type: 'text' } } },
        plan_en: { name: 'plan_en', fields: { name: { type: 'text' } } },
        price_book: { name: 'price_book', fields: { name: { type: 'text' } } },
    };
    return {
        getObject: vi.fn(async (name: string) => objects[name]),
        listObjects: vi.fn(async () => Object.values(objects)),
        register: vi.fn(async () => {}),
        get: vi.fn(async () => undefined),
        list: vi.fn(async () => []),
        unregister: vi.fn(async () => {}),
        exists: vi.fn(async () => false),
        listNames: vi.fn(async () => []),
    } as unknown as IMetadataService;
}

/** Unscoped on both axes — loads under every locale. */
const ACCOUNT_DATASET = {
    object: 'account',
    externalId: 'name',
    mode: 'upsert',
    records: [{ name: 'Acme Corporation' }],
};

/** The Chinese market's copy of the demo plans. */
const PLAN_ZH_DATASET = {
    object: 'plan_zh',
    externalId: 'name',
    mode: 'upsert',
    locale: ['zh-CN'],
    records: [{ name: '专业版' }],
};

/** The English market's copy of the same demo plans. */
const PLAN_EN_DATASET = {
    object: 'plan_en',
    externalId: 'name',
    mode: 'upsert',
    locale: ['en'],
    records: [{ name: 'Professional' }],
};

const ALL_DATASETS = [ACCOUNT_DATASET, PLAN_ZH_DATASET, PLAN_EN_DATASET];

// [#40731] Every case in this file starts with `OS_SEED_LOCALE` unset, so a
// developer shell that exports it cannot turn the default-path cases red; the
// value the shell had is put back after each case.
const OLD_SEED_LOCALE = process.env.OS_SEED_LOCALE;
beforeEach(() => {
    delete process.env.OS_SEED_LOCALE;
});
afterEach(() => {
    if (OLD_SEED_LOCALE === undefined) delete process.env.OS_SEED_LOCALE;
    else process.env.OS_SEED_LOCALE = OLD_SEED_LOCALE;
});

describe('AppPlugin supplies SeedLoaderConfig.locale (#16595)', () => {
    const OLD_BUDGET = process.env.OS_INLINE_SEED_BUDGET_MS;
    const OLD_MULTI = process.env.OS_MULTI_ORG_ENABLED;
    const OLD_NODE_ENV = process.env.NODE_ENV;

    let engine: IDataEngine;
    let store: Record<string, any[]>;
    let metadata: IMetadataService;
    let logger: { info: any; warn: any; error: any; debug: any };
    let services: Map<string, unknown>;
    let hooks: Map<string, Array<(payload: any) => any>>;

    const makeContext = (): PluginContext => ({
        logger,
        registerService: vi.fn((name: string, svc: unknown) => { services.set(name, svc); }),
        getService: vi.fn((name: string) => {
            if (name === 'objectql') return engine;
            if (name === 'metadata') return metadata;
            return services.get(name);
        }),
        getServices: vi.fn(() => services),
        hook: vi.fn((event: string, fn: (payload: any) => any) => {
            const list = hooks.get(event) ?? [];
            list.push(fn);
            hooks.set(event, list);
        }),
        trigger: vi.fn(),
    }) as unknown as PluginContext;

    /** `objects`, in engine-insert order, that actually received rows. */
    const seededObjects = () => Object.keys(store).sort();

    const bundle = (i18n?: unknown, datasets = ALL_DATASETS) => ({
        id: 'com.example.locale-producer-app',
        ...(i18n ? { i18n } : {}),
        data: datasets,
    });

    beforeEach(() => {
        process.env.OS_INLINE_SEED_BUDGET_MS = '60000';
        delete process.env.OS_MULTI_ORG_ENABLED;
        ({ engine, store } = createEngine());
        metadata = createMetadata();
        logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        services = new Map();
        hooks = new Map();
    });

    afterEach(() => {
        if (OLD_BUDGET === undefined) delete process.env.OS_INLINE_SEED_BUDGET_MS;
        else process.env.OS_INLINE_SEED_BUDGET_MS = OLD_BUDGET;
        if (OLD_MULTI === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
        else process.env.OS_MULTI_ORG_ENABLED = OLD_MULTI;
        if (OLD_NODE_ENV === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = OLD_NODE_ENV;
    });

    // ── Call site 1: the inline boot seed ───────────────────────────────────
    describe('inline boot seed', () => {
        /**
         * ⭐ THE NEGATIVE LEG. `plan_zh` is a dataset that loads TODAY on this
         * boot path — before the wiring, `config.locale` was undefined, the
         * filter returned its input, and its row landed on an `en` stack. It
         * must not any more.
         */
        it('drops a locale-scoped dataset the declared `i18n.defaultLocale` excludes', async () => {
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_en']);
            expect(store.plan_zh).toBeUndefined();
        });

        it('keeps the dataset the declared locale selects, and drops the other market', async () => {
            const plugin = new AppPlugin(bundle({ defaultLocale: 'zh-CN' }));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_zh']);
            expect(store.plan_en).toBeUndefined();
            expect(store.plan_zh).toEqual([expect.objectContaining({ name: '专业版' })]);
        });

        /**
         * The absence case, and the reason `warnOnUnresolvedLocaleScope` STAYS.
         * An app that declares no `i18n` block sends no `locale` key at all, so
         * the axis is inert and every dataset loads — the pre-#16510 behaviour,
         * unchanged. Wiring a producer must not silently start dropping rows on
         * stacks that never opted in, and the loader still says so out loud.
         */
        it('sends no locale — and the loader warns — when the app declares none', async () => {
            const plugin = new AppPlugin(bundle(undefined));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_en', 'plan_zh']);
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('No locale was supplied'),
                expect.anything(),
            );
        });

        /** An empty / non-string `defaultLocale` is an absence, not a filter. */
        it('treats a blank `defaultLocale` as no locale rather than as a filter', async () => {
            const plugin = new AppPlugin(bundle({ defaultLocale: '' }));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_en', 'plan_zh']);
        });

        /** The legacy nested-manifest bundle shape resolves the same key. */
        it('reads `i18n.defaultLocale` off a nested `manifest` bundle too', async () => {
            const plugin = new AppPlugin({
                manifest: { id: 'com.example.locale-producer-app', i18n: { defaultLocale: 'zh-CN' } },
                data: ALL_DATASETS,
            });

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_zh']);
        });
    });

    // ── Call site 2: the per-org replayer ───────────────────────────────────
    describe('per-org replayer (multi-tenant provisioning)', () => {
        it('filters the replayed datasets by the declared locale', async () => {
            process.env.OS_MULTI_ORG_ENABLED = 'true';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }));

            await plugin.start(makeContext());
            // Multi-tenant boot writes nothing inline — the replayer is the path.
            expect(seededObjects()).toEqual([]);

            const replayer = services.get('seed-replayer') as (orgId: string) => Promise<any>;
            expect(typeof replayer).toBe('function');
            await replayer('org_1');

            expect(seededObjects()).toEqual(['account', 'plan_en']);
            expect(store.plan_zh).toBeUndefined();
        });
    });

    // ── Call site 3: the dev hot-reload seeder ──────────────────────────────
    describe('dev hot-reload seeder', () => {
        it('filters the newly-registered objects’ seeds by the declared locale', async () => {
            process.env.NODE_ENV = 'development';
            // Boot with NO datasets so every object below is "first seen".
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }, []));

            await plugin.start(makeContext());

            const reloaded = hooks.get('metadata:reloaded') ?? [];
            expect(reloaded).toHaveLength(1);

            await reloaded[0]!({
                metadata: {
                    objects: [{ name: 'account' }, { name: 'plan_zh' }, { name: 'plan_en' }],
                    data: ALL_DATASETS,
                },
            });

            expect(seededObjects()).toEqual(['account', 'plan_en']);
            expect(store.plan_zh).toBeUndefined();
        });
    });

    // ── [#39021] The host's boot-seed locale, OS_SEED_LOCALE ────────────────
    describe('host override (OS_SEED_LOCALE, #39021)', () => {
        // The file-level hooks unset and restore OS_SEED_LOCALE around each case.

        it('seeds the market the host names on an `en` app, and leaves the app default alone', async () => {
            process.env.OS_SEED_LOCALE = 'zh-CN';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_zh']);
            expect(store.plan_en).toBeUndefined();
            expect(logger.info).toHaveBeenCalledWith(expect.stringContaining("zh-CN (the host's OS_SEED_LOCALE)"));
        });

        it('compares the tag case-insensitively, as the loader does', async () => {
            process.env.OS_SEED_LOCALE = 'zh-cn';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_zh']);
        });

        it('changes nothing when unset or blank', async () => {
            process.env.OS_SEED_LOCALE = '  ';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account', 'plan_en']);
        });

        it('refuses the boot seed, writing nothing, when no dataset names the tag', async () => {
            process.env.OS_SEED_LOCALE = 'zh';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual([]);
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringMatching(/Boot seed refused: OS_SEED_LOCALE=zh is named by no seed dataset \(declared locales: zh-CN, en\)/),
                expect.anything(),
            );
            const summary = services.get('seed-summary') as { sources?: Array<{ rejected: number }> } | undefined;
            expect(JSON.stringify(summary)).toContain('"rejected":1');
        });

        it('warns once and seeds everything when no dataset declares a locale', async () => {
            process.env.OS_SEED_LOCALE = 'zh-CN';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }, [ACCOUNT_DATASET]));

            await plugin.start(makeContext());

            expect(seededObjects()).toEqual(['account']);
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('OS_SEED_LOCALE=zh-CN changes nothing'),
                expect.anything(),
            );
        });

        it('leaves the per-org replay on its own rungs', async () => {
            process.env.OS_SEED_LOCALE = 'zh-CN';
            process.env.OS_MULTI_ORG_ENABLED = 'true';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }));

            await plugin.start(makeContext());
            const replayer = services.get('seed-replayer') as (orgId: string) => Promise<any>;
            await replayer('org_1');

            expect(seededObjects()).toEqual(['account', 'plan_en']);
        });

        it('applies to the dev hot-reload seeder too', async () => {
            process.env.OS_SEED_LOCALE = 'zh-CN';
            process.env.NODE_ENV = 'development';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }, []));

            await plugin.start(makeContext());
            const reloaded = hooks.get('metadata:reloaded') ?? [];
            await reloaded[0]!({
                metadata: {
                    objects: [{ name: 'account' }, { name: 'plan_zh' }, { name: 'plan_en' }],
                    data: ALL_DATASETS,
                },
            });

            expect(seededObjects()).toEqual(['account', 'plan_zh']);
        });

        /**
         * [#40731] The hot-reload judge reads the whole reparsed artifact, as the
         * boot reads its whole bundle. `plan_global`'s only set is a `fallback`
         * set that does not list `zh-CN`; `plan_zh` (already known) names it. A
         * fresh boot loads `plan_global` as its fallback, so the hot reload must
         * too. Before, the judge read only the new object's set and refused it.
         */
        it('judges a new object against the whole artifact, so its fallback set loads as at boot', async () => {
            process.env.OS_SEED_LOCALE = 'zh-CN';
            process.env.NODE_ENV = 'development';
            const PLAN_GLOBAL_FALLBACK = {
                object: 'plan_global',
                externalId: 'name',
                mode: 'upsert',
                locale: ['en'],
                fallback: true,
                records: [{ name: 'Global' }],
            };
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }, []));

            await plugin.start(makeContext());
            const reloaded = hooks.get('metadata:reloaded') ?? [];
            // First reload: `plan_zh` becomes known.
            await reloaded[0]!({
                metadata: { objects: [{ name: 'plan_zh' }], data: [PLAN_ZH_DATASET] },
            });
            expect(seededObjects()).toEqual(['plan_zh']);

            // Second reload adds `plan_global`, whose only set is the fallback.
            await reloaded[0]!({
                metadata: {
                    objects: [{ name: 'plan_zh' }, { name: 'plan_global' }],
                    data: [PLAN_ZH_DATASET, PLAN_GLOBAL_FALLBACK],
                },
            });

            expect(seededObjects()).toEqual(['plan_global', 'plan_zh']);
            expect(store.plan_global?.map((r: any) => r.name)).toEqual(['Global']);
            expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('named by no seed dataset'));
        });

        it('still refuses a hot-reload seed when no dataset of the artifact names the tag', async () => {
            process.env.OS_SEED_LOCALE = 'fr';
            process.env.NODE_ENV = 'development';
            const plugin = new AppPlugin(bundle({ defaultLocale: 'en' }, []));

            await plugin.start(makeContext());
            const reloaded = hooks.get('metadata:reloaded') ?? [];
            await reloaded[0]!({
                metadata: {
                    objects: [{ name: 'account' }, { name: 'plan_zh' }, { name: 'plan_en' }],
                    data: ALL_DATASETS,
                },
            });

            expect(seededObjects()).toEqual([]);
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringMatching(/hot-reload seed for account, plan_zh, plan_en skipped — Boot seed refused: OS_SEED_LOCALE=fr/),
            );
        });
    });
});

/**
 * [#30281] The per-org replay resolves its locale PER ORGANIZATION, at replay
 * time (maintainer ruling A, 2026-11-05: the install paths pick datasets by
 * locale). Before, the replayer captured the boot bundle's `i18n.defaultLocale`
 * once, so every organization founded in one process got the boot's market.
 *
 * The rungs, first answer wins (`resolveSeedLocaleForLoad`): the organization's
 * Localization setting (only a value somebody SET — the manifest's `en-US`
 * default is `source: 'default'` and does not count), then the founder's
 * `sys_user.locale`, then the app's declared default. Rows reaching the engine
 * are the assertion, as in the suite above.
 */
describe('per-org replay resolves the locale per organization (#30281)', () => {
    const OLD_MULTI = process.env.OS_MULTI_ORG_ENABLED;
    let engine: IDataEngine;
    let store: Record<string, any[]>;
    let services: Map<string, unknown>;
    let logger: { info: any; warn: any; error: any; debug: any };

    /** The organization's own setting, as the settings service resolves it. */
    let settingFor: Record<string, { value: string; source: string }>;
    let settingsGet: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        process.env.OS_MULTI_ORG_ENABLED = 'true';
        ({ engine, store } = createEngine());
        services = new Map();
        logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        settingFor = {};
        settingsGet = vi.fn(async (_ns: string, _key: string, ctx?: { tenantId?: string }) =>
            settingFor[ctx?.tenantId ?? ''] ?? { value: 'en-US', source: 'default' });
        services.set('settings', { get: settingsGet });
    });
    afterEach(() => {
        if (OLD_MULTI === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
        else process.env.OS_MULTI_ORG_ENABLED = OLD_MULTI;
    });

    const ctx = (): PluginContext => ({
        logger,
        registerService: vi.fn((name: string, svc: unknown) => { services.set(name, svc); }),
        getService: vi.fn((name: string) => {
            if (name === 'objectql') return engine;
            if (name === 'metadata') return createMetadata();
            return services.get(name);
        }),
        getServices: vi.fn(() => services),
        hook: vi.fn(),
        trigger: vi.fn(),
    }) as unknown as PluginContext;

    /** Boot a multi-tenant app and hand back its registered replayer. */
    async function bootReplayer(defaultLocale: string | undefined, datasets = ALL_DATASETS) {
        const plugin = new AppPlugin({
            id: 'com.example.per-org-locale-app',
            ...(defaultLocale ? { i18n: { defaultLocale } } : {}),
            data: datasets,
        });
        await plugin.start(ctx());
        const replayer = services.get('seed-replayer') as (orgId: string, options?: { userId?: string }) => Promise<any>;
        expect(typeof replayer).toBe('function');
        return replayer;
    }

    /** The plan objects an organization received rows in. */
    const plansOf = (orgId: string) =>
        ['plan_en', 'plan_zh'].filter((o) => (store[o] ?? []).some((r) => r.organization_id === orgId));

    it('two organizations with different Localization settings get different datasets in one process', async () => {
        settingFor.org_zh = { value: 'zh-CN', source: 'tenant' };
        settingFor.org_en = { value: 'en', source: 'tenant' };
        const replayer = await bootReplayer('en');

        await replayer('org_zh');
        await replayer('org_en');

        expect(plansOf('org_zh')).toEqual(['plan_zh']);
        expect(plansOf('org_en')).toEqual(['plan_en']);
        // Each read named its own organization.
        expect(settingsGet).toHaveBeenCalledWith('localization', 'locale', { tenantId: 'org_zh' });
        expect(settingsGet).toHaveBeenCalledWith('localization', 'locale', { tenantId: 'org_en' });
    });

    it('a deployment-wide `global` value counts as set', async () => {
        settingFor.org_new = { value: 'zh-CN', source: 'global' };
        const replayer = await bootReplayer('en');

        await replayer('org_new');

        expect(plansOf('org_new')).toEqual(['plan_zh']);
    });

    it('at founding (no setting yet) the founder\'s language decides — option (a)', async () => {
        store.sys_user = [{ id: 'usr_founder', locale: 'zh-CN' }];
        const replayer = await bootReplayer('en');

        await replayer('org_new', { userId: 'usr_founder' });

        expect(plansOf('org_new')).toEqual(['plan_zh']);
    });

    it('the manifest\'s `en-US` default is not a choice: it never outranks the founder', async () => {
        // `settingFor` is empty, so the service answers its built-in default.
        store.sys_user = [{ id: 'usr_founder', locale: 'zh-CN' }];
        const replayer = await bootReplayer('en');

        await replayer('org_new', { userId: 'usr_founder' });

        expect(plansOf('org_new')).toEqual(['plan_zh']);
        expect(store.plan_en).toBeUndefined();
    });

    it('the organization\'s setting outranks the founder\'s language', async () => {
        settingFor.org_new = { value: 'en', source: 'tenant' };
        store.sys_user = [{ id: 'usr_founder', locale: 'zh-CN' }];
        const replayer = await bootReplayer('zh-CN');

        await replayer('org_new', { userId: 'usr_founder' });

        expect(plansOf('org_new')).toEqual(['plan_en']);
    });

    it('no founder and no setting ⇒ the app\'s declared default — option (c)', async () => {
        const replayer = await bootReplayer('zh-CN');

        await replayer('org_sys');

        expect(plansOf('org_sys')).toEqual(['plan_zh']);
    });

    it('a founder with no stored language falls through to the app\'s default', async () => {
        store.sys_user = [{ id: 'usr_blank', locale: '' }];
        const replayer = await bootReplayer('zh-CN');

        await replayer('org_new', { userId: 'usr_blank' });

        expect(plansOf('org_new')).toEqual(['plan_zh']);
    });

    it('a host with no settings service still honours the founder', async () => {
        services.delete('settings');
        store.sys_user = [{ id: 'usr_founder', locale: 'zh-CN' }];
        const replayer = await bootReplayer('en');

        await replayer('org_new', { userId: 'usr_founder' });

        expect(plansOf('org_new')).toEqual(['plan_zh']);
    });

    it('nothing answers ⇒ no locale: every dataset loads and the loader says so', async () => {
        const replayer = await bootReplayer(undefined);

        await replayer('org_new');

        expect(plansOf('org_new')).toEqual(['plan_en', 'plan_zh']);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('No locale was supplied'), expect.anything());
    });

    it('a dataset without `locale` loads whatever the organization speaks (item 4)', async () => {
        settingFor.org_zh = { value: 'zh-CN', source: 'tenant' };
        settingFor.org_en = { value: 'en', source: 'tenant' };
        const replayer = await bootReplayer('en');

        await replayer('org_zh');
        await replayer('org_en');

        expect((store.account ?? []).map((r) => r.organization_id).sort()).toEqual(['org_en', 'org_zh']);
    });

    it('reads nothing when no dataset declares a locale', async () => {
        store.sys_user = [{ id: 'usr_founder', locale: 'zh-CN' }];
        const replayer = await bootReplayer('en', [ACCOUNT_DATASET]);

        await replayer('org_new', { userId: 'usr_founder' });

        expect(settingsGet).not.toHaveBeenCalled();
        expect((engine.find as any).mock.calls.some((c: any[]) => c[0] === 'sys_user')).toBe(false);
        expect((store.account ?? []).map((r) => r.organization_id)).toEqual(['org_new']);
    });

    it('a settings read that fails writes nothing — no other language is seeded over a choice that could not be read', async () => {
        settingsGet.mockRejectedValueOnce(new Error('settings backend down'));
        store.sys_user = [{ id: 'usr_founder', locale: 'en' }];
        const replayer = await bootReplayer('en');

        await expect(replayer('org_new', { userId: 'usr_founder' })).rejects.toThrow('settings backend down');

        expect(plansOf('org_new')).toEqual([]);
        expect(store.account).toBeUndefined();
    });
});

/** [#30281] Reading the app's declared default off a package body. */
describe('appDefaultSeedLocale (#30281)', () => {
    it('reads `i18n.defaultLocale` at the top level, then off a nested `manifest`', () => {
        expect(appDefaultSeedLocale({ i18n: { defaultLocale: 'zh-CN' } })).toBe('zh-CN');
        expect(appDefaultSeedLocale({ manifest: { i18n: { defaultLocale: 'ja-JP' } } })).toBe('ja-JP');
    });

    it('a legacy `i18n` array of translation bundles declares no default', () => {
        expect(appDefaultSeedLocale({ i18n: [{ 'zh-CN': {} }] })).toBeUndefined();
    });

    it('a blank or missing default is no default', () => {
        expect(appDefaultSeedLocale({ i18n: { defaultLocale: '  ' } })).toBeUndefined();
        expect(appDefaultSeedLocale({})).toBeUndefined();
        expect(appDefaultSeedLocale(undefined)).toBeUndefined();
    });
});

/**
 * `Seed.fallback` on every path that picks datasets by locale (ADR-0049: the
 * key is honoured where a load filters, not only in the loader's own suite).
 * A `zh-CN` and an `en` set of the standard price book, the `en` set marked
 * `fallback: true`: an organization on `ja-JP`, which neither set names, gets
 * the `en` set. Each path carries a control: the same sets UNMARKED give the
 * `ja-JP` load no price book, which is the behaviour before the key existed.
 */
describe('Seed.fallback on the boot and install paths', () => {
    const OLD_BUDGET = process.env.OS_INLINE_SEED_BUDGET_MS;
    const OLD_MULTI = process.env.OS_MULTI_ORG_ENABLED;
    const OLD_NODE_ENV = process.env.NODE_ENV;

    const ZH = { object: 'price_book', externalId: 'name', mode: 'upsert', locale: ['zh-CN'], records: [{ name: '标准价格表' }] };
    const EN = { object: 'price_book', externalId: 'name', mode: 'upsert', locale: ['en', 'en-US'], records: [{ name: 'Standard' }] };
    const MARKED = [ZH, { ...EN, fallback: true }];
    const UNMARKED = [ZH, EN];

    let engine: IDataEngine;
    let store: Record<string, any[]>;
    let services: Map<string, unknown>;
    let hooks: Map<string, Array<(payload: any) => any>>;
    let logger: { info: any; warn: any; error: any; debug: any };
    let settingFor: Record<string, { value: string; source: string }>;

    beforeEach(() => {
        process.env.OS_INLINE_SEED_BUDGET_MS = '60000';
        delete process.env.OS_MULTI_ORG_ENABLED;
        ({ engine, store } = createEngine());
        services = new Map();
        hooks = new Map();
        logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        settingFor = {};
        services.set('settings', {
            get: vi.fn(async (_ns: string, _key: string, ctx?: { tenantId?: string }) =>
                settingFor[ctx?.tenantId ?? ''] ?? { value: 'en-US', source: 'default' }),
        });
    });
    afterEach(() => {
        if (OLD_BUDGET === undefined) delete process.env.OS_INLINE_SEED_BUDGET_MS;
        else process.env.OS_INLINE_SEED_BUDGET_MS = OLD_BUDGET;
        if (OLD_MULTI === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
        else process.env.OS_MULTI_ORG_ENABLED = OLD_MULTI;
        if (OLD_NODE_ENV === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = OLD_NODE_ENV;
    });

    const ctx = (): PluginContext => ({
        logger,
        registerService: vi.fn((name: string, svc: unknown) => { services.set(name, svc); }),
        getService: vi.fn((name: string) => {
            if (name === 'objectql') return engine;
            if (name === 'metadata') return createMetadata();
            return services.get(name);
        }),
        getServices: vi.fn(() => services),
        hook: vi.fn((event: string, fn: (payload: any) => any) => {
            const list = hooks.get(event) ?? [];
            list.push(fn);
            hooks.set(event, list);
        }),
        trigger: vi.fn(),
    }) as unknown as PluginContext;

    const priceBooks = () => (store.price_book ?? []).map((r) => r.name).sort();
    const app = (defaultLocale: string | undefined, data: unknown[]) => new AppPlugin({
        id: 'com.example.fallback-app',
        ...(defaultLocale ? { i18n: { defaultLocale } } : {}),
        data,
    });

    describe('boot: filters on the app\'s i18n.defaultLocale', () => {
        it('inline boot seed: a ja-JP app gets the fallback set', async () => {
            await app('ja-JP', MARKED).start(ctx());
            expect(priceBooks()).toEqual(['Standard']);
        });

        it('inline boot seed control: unmarked, a ja-JP app gets no price book', async () => {
            await app('ja-JP', UNMARKED).start(ctx());
            expect(priceBooks()).toEqual([]);
        });

        it('inline boot seed: a zh-CN app gets its own set, not the fallback', async () => {
            await app('zh-CN', MARKED).start(ctx());
            expect(priceBooks()).toEqual(['标准价格表']);
        });

        it('dev hot reload: a ja-JP app gets the fallback set; unmarked, none', async () => {
            process.env.NODE_ENV = 'development';
            const reload = async (data: unknown[]) => {
                hooks = new Map();
                ({ engine, store } = createEngine());
                await app('ja-JP', []).start(ctx());
                await hooks.get('metadata:reloaded')![0]!({ metadata: { objects: [{ name: 'price_book' }], data } });
                return priceBooks();
            };
            expect(await reload(MARKED)).toEqual(['Standard']);
            expect(await reload(UNMARKED)).toEqual([]);
        });
    });

    describe('per-organization replay: filters on resolveSeedLocaleForLoad', () => {
        const replayerOf = async (data: unknown[]) => {
            process.env.OS_MULTI_ORG_ENABLED = 'true';
            await app('en', data).start(ctx());
            return services.get('seed-replayer') as (orgId: string, options?: { userId?: string }) => Promise<any>;
        };

        it('an organization whose Localization setting is ja-JP gets the fallback set; unmarked, none', async () => {
            settingFor.org_ja = { value: 'ja-JP', source: 'tenant' };
            await (await replayerOf(MARKED))('org_ja');
            expect(priceBooks()).toEqual(['Standard']);

            ({ engine, store } = createEngine());
            await (await replayerOf(UNMARKED))('org_ja');
            expect(priceBooks()).toEqual([]);
        });

        it('a founder whose language is es-ES gets the fallback set', async () => {
            store.sys_user = [{ id: 'usr_es', locale: 'es-ES' }];
            await (await replayerOf(MARKED))('org_new', { userId: 'usr_es' });
            expect(priceBooks()).toEqual(['Standard']);
        });

        /**
         * An un-owned merge appends to the shared `seed-datasets` list, as a
         * config app's boot does (the install door replaces its package's
         * entries instead, #35109). The loader counts distinct declarations,
         * so a second copy of the one fallback set is not a second fallback set.
         */
        it('a replay after the same package merged twice still gets the fallback set, and the rest seeds', async () => {
            settingFor.org_ja = { value: 'ja-JP', source: 'tenant' };
            const data = [ACCOUNT_DATASET, ...MARKED];
            const replay = await replayerOf(data);
            await app('en', data).start(ctx());
            expect((services.get('seed-datasets') as unknown[]).length).toBe(6);

            const summary = await replay('org_ja');
            expect(priceBooks()).toEqual(['Standard']);
            expect((store.account ?? []).map((r) => r.name)).toEqual(['Acme Corporation']);
            expect(summary.errors ?? []).toEqual([]);
        });

        /**
         * Object names are global: two packages that each mark a different
         * fallback set for one object leave no single choice. Only that
         * object's fallback choice is refused: each marked set still loads for
         * the locales it lists, and every other object still seeds.
         */
        it('two packages marking different fallback sets of one object refuse only that object\'s fallback choice', async () => {
            settingFor.org_ja = { value: 'ja-JP', source: 'tenant' };
            const replay = await replayerOf([ACCOUNT_DATASET, ...MARKED]);
            const DE = { object: 'price_book', externalId: 'name', mode: 'upsert', locale: ['de-DE'], fallback: true, records: [{ name: 'Standardpreisliste' }] };
            await new AppPlugin({ id: 'com.example.second-app', data: [DE, PLAN_EN_DATASET] }).start(ctx());

            settingFor.org_en = { value: 'en', source: 'tenant' };
            await replay('org_ja');
            expect(store.price_book).toBeUndefined();
            expect((store.account ?? []).map((r) => r.name)).toEqual(['Acme Corporation']);
            expect(logger.warn.mock.calls.map((c: any[]) => String(c[0])).filter((m: string) => m.includes("'price_book' mark 2 different sets"))).toHaveLength(1);

            // The other package's other object seeds where its locale matches, and
            // the first package's marked en set loads for en, as it would unmarked.
            await replay('org_en');
            expect((store.plan_en ?? []).map((r) => r.name)).toEqual(['Professional']);
            expect(priceBooks()).toEqual(['Standard']);
        });

        /**
         * Two un-owned merges of one app's versions leave version 2's datasets
         * beside version 1's on the shared list (the install door's upgrade no
         * longer does, #35109). When the marked set changed between the
         * versions, the list holds two distinct marked declarations of one
         * object from one correctly authored package. Only the fallback choice
         * is refused: an `en` organization gets what the same versions give it
         * unmarked, and a `ja-JP` organization gets what it got before the key
         * existed.
         */
        it('a replay after an upgrade that changed the marked set: en gets its rows, ja-JP no fallback, warn names the object', async () => {
            settingFor.org_en = { value: 'en', source: 'tenant' };
            settingFor.org_ja = { value: 'ja-JP', source: 'tenant' };
            const EN_V2_RECORDS = [{ name: 'Standard' }, { name: 'Partner' }];
            const replayAfterUpgrade = async (v1: unknown[], v2: unknown[], organizationId: string) => {
                // A fresh process per organization: its own shared list, replayer and engine.
                const settings = services.get('settings');
                services = new Map([['settings', settings]]);
                hooks = new Map();
                ({ engine, store } = createEngine());
                logger.warn.mockClear();
                const replay = await replayerOf(v1);
                await app('en', v2).start(ctx());
                expect((services.get('seed-datasets') as unknown[]).length).toBe(v1.length + v2.length);
                await replay(organizationId);
                const warned = logger.warn.mock.calls.map((c: any[]) => String(c[0])).filter((m: string) => m.includes("'price_book' mark 2 different sets"));
                return { priceBooks: priceBooks(), account: (store.account ?? []).map((r) => r.name), warned: warned.length };
            };
            const V1_MARKED = [ACCOUNT_DATASET, ...MARKED];
            const V2_MARKED = [ACCOUNT_DATASET, ZH, { ...EN, fallback: true, records: EN_V2_RECORDS }];
            const V1_UNMARKED = [ACCOUNT_DATASET, ...UNMARKED];
            const V2_UNMARKED = [ACCOUNT_DATASET, ZH, { ...EN, records: EN_V2_RECORDS }];

            for (const [org, expected] of [['org_en', ['Partner', 'Standard']], ['org_ja', []]] as const) {
                const marked = await replayAfterUpgrade(V1_MARKED, V2_MARKED, org);
                const control = await replayAfterUpgrade(V1_UNMARKED, V2_UNMARKED, org);
                expect(marked.priceBooks, org).toEqual(expected);
                expect(marked.priceBooks, org).toEqual(control.priceBooks);
                expect(marked.account, org).toEqual(['Acme Corporation']);
                expect(control.account, org).toEqual(['Acme Corporation']);
                expect(marked.warned, org).toBe(1);
                expect(control.warned, org).toBe(0);
            }
        });
    });

    /**
     * The install, sample-data reseed and restart heal build their request the
     * way `marketplace-install-local-plugin.ts#runInlineSeed` does: the locale
     * from `resolveSeedLocaleForLoad`, then `SeedLoaderRequestSchema.parse`,
     * then `SeedLoaderService.load`. Reproduced here with the same three calls,
     * one question per path.
     */
    describe('install, reseed and heal: resolveSeedLocaleForLoad → SeedLoaderService', () => {
        const runInlineSeed = async (
            data: unknown[],
            question: { organizationId?: string; userId?: string; appDefaultLocale?: string },
        ) => {
            const host = ctx();
            const seedLocale = await resolveSeedLocaleForLoad(host, { seeds: data, ...question });
            const request = SeedLoaderRequestSchema.parse({
                seeds: data,
                config: {
                    multiPass: true,
                    ...(question.organizationId ? { organizationId: question.organizationId } : {}),
                    ...(seedLocale ? { locale: seedLocale.locale } : {}),
                },
            });
            return new SeedLoaderService(engine, createMetadata(), logger as any).load(request);
        };

        it('install: the organization\'s ja-JP setting gets the fallback set; unmarked, none', async () => {
            settingFor.org_ja = { value: 'ja-JP', source: 'tenant' };
            const marked = await runInlineSeed(MARKED, { organizationId: 'org_ja', userId: 'usr_x', appDefaultLocale: 'zh-CN' });
            expect(marked.success).toBe(true);
            expect(priceBooks()).toEqual(['Standard']);

            ({ engine, store } = createEngine());
            await runInlineSeed(UNMARKED, { organizationId: 'org_ja', userId: 'usr_x', appDefaultLocale: 'zh-CN' });
            expect(priceBooks()).toEqual([]);
        });

        it('reseed: the reseeding user\'s es-ES language gets the fallback set', async () => {
            store.sys_user = [{ id: 'usr_es', locale: 'es-ES' }];
            await runInlineSeed(MARKED, { organizationId: 'org_1', userId: 'usr_es' });
            expect(priceBooks()).toEqual(['Standard']);
        });

        it('heal: no organization and no user, the package\'s ja-JP default gets the fallback set', async () => {
            await runInlineSeed(MARKED, { appDefaultLocale: 'ja-JP' });
            expect(priceBooks()).toEqual(['Standard']);
        });

        it('two different marked sets of one object refuse that object\'s fallback choice; the rest seeds', async () => {
            settingFor.org_ja = { value: 'ja-JP', source: 'tenant' };
            const DOUBLY_MARKED = [ACCOUNT_DATASET, { ...ZH, fallback: true }, { ...EN, fallback: true }];
            const result = await runInlineSeed(DOUBLY_MARKED, { organizationId: 'org_ja' });
            expect(result.success).toBe(false);
            expect(result.errors.map((e) => e.field)).toEqual(['fallback']);
            expect(store.price_book).toBeUndefined();
            expect((store.account ?? []).map((r) => r.name)).toEqual(['Acme Corporation']);

            // A locale a marked set lists still gets that set.
            ({ engine, store } = createEngine());
            settingFor.org_zh = { value: 'zh-CN', source: 'tenant' };
            await runInlineSeed(DOUBLY_MARKED, { organizationId: 'org_zh' });
            expect(priceBooks()).toEqual(['标准价格表']);
        });

        it('the same marked set twice in one request (a list merged twice) is one fallback set', async () => {
            settingFor.org_ja = { value: 'ja-JP', source: 'tenant' };
            const result = await runInlineSeed([...MARKED, ...structuredClone(MARKED)], { organizationId: 'org_ja' });
            expect(result.success).toBe(true);
            expect(priceBooks()).toEqual(['Standard']);
        });

        it('a marked set with no locale is refused when the request is parsed', () => {
            const parsed = SeedLoaderRequestSchema.safeParse({
                seeds: [{ object: 'price_book', fallback: true, records: [{ name: 'Standard' }] }],
                config: { locale: 'ja-JP' },
            });
            expect(parsed.success).toBe(false);
            expect(!parsed.success && parsed.error.issues[0]?.path).toEqual(['seeds', 0, 'fallback']);
        });
    });
});

/**
 * #35109, carried from the contract review of `Seed.fallback` (N5): a dataset
 * that declares `dependsOn` an object whose fallback choice is refused, for an
 * organization whose locale no set lists, refuses the whole load. On the
 * append-only shared list an upgrade that changed a package's marked set built
 * exactly that: v1's and v2's marked sets side by side, the choice refused,
 * the dependent dataset left without its target. The install door's merge now
 * names the package, so v2 replaces v1 on the list and the replay is v2's
 * alone: one marked set, chosen, and the dependent dataset loads after it.
 */
describe('an upgrade that changed the marked set, on the replaced list: the dependent dataset loads (#35109)', () => {
    const OLD_MULTI = process.env.OS_MULTI_ORG_ENABLED;
    const ZH = { object: 'price_book', externalId: 'name', mode: 'upsert', locale: ['zh-CN'], records: [{ name: '标准价格表' }] };
    const EN = { object: 'price_book', externalId: 'name', mode: 'upsert', locale: ['en', 'en-US'], records: [{ name: 'Standard' }] };
    const QUOTE = { object: 'quote', externalId: 'name', mode: 'upsert', dependsOn: ['price_book'], records: [{ name: 'Q-1' }] };
    const V1 = [ZH, { ...EN, fallback: true }, QUOTE];
    const V2 = [ZH, { ...EN, fallback: true, records: [{ name: 'Standard' }, { name: 'Partner' }] }, QUOTE];

    let engine: IDataEngine;
    let store: Record<string, any[]>;
    let services: Map<string, unknown>;
    let logger: { info: any; warn: any; error: any; debug: any };

    beforeEach(() => {
        process.env.OS_MULTI_ORG_ENABLED = 'true';
        ({ engine, store } = createEngine());
        services = new Map();
        logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        services.set('settings', {
            get: vi.fn(async (_ns: string, _key: string, c?: { tenantId?: string }) =>
                c?.tenantId === 'org_ja' ? { value: 'ja-JP', source: 'tenant' } : { value: 'en-US', source: 'default' }),
        });
    });
    afterEach(() => {
        if (OLD_MULTI === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
        else process.env.OS_MULTI_ORG_ENABLED = OLD_MULTI;
    });

    const metadata = (): IMetadataService => {
        const base = createMetadata();
        const quote = { name: 'quote', fields: { name: { type: 'text' } } };
        return {
            ...base,
            getObject: vi.fn(async (name: string) => (name === 'quote' ? quote : base.getObject(name))),
            listObjects: vi.fn(async () => [...(await base.listObjects()), quote]),
        } as unknown as IMetadataService;
    };
    const ctx = (): PluginContext => ({
        logger,
        registerService: vi.fn((name: string, svc: unknown) => { services.set(name, svc); }),
        getService: vi.fn((name: string) => {
            if (name === 'objectql') return engine;
            if (name === 'metadata') return metadata();
            return services.get(name);
        }),
        getServices: vi.fn(() => services),
        hook: vi.fn(),
        trigger: vi.fn(),
    }) as unknown as PluginContext;

    it('a ja-JP organization founded after the upgrade gets v2\'s fallback set, the dependent quote and the host\'s rows', async () => {
        const host = ctx();
        await new AppPlugin({ id: 'com.example.host', data: [ACCOUNT_DATASET] }).start(host);
        const replay = services.get('seed-replayer') as (organizationId: string) => Promise<any>;

        // The install door's merges, as the marketplace install and upgrade make them.
        mergeSeedDatasets(host, V1, 'com.example.priced');
        mergeSeedDatasets(host, V2, 'com.example.priced');
        expect((services.get('seed-datasets') as unknown[]).length).toBe(1 + V2.length);

        const summary = await replay('org_ja');
        expect(summary.errors ?? []).toEqual([]);
        expect((store.price_book ?? []).map((r) => r.name).sort()).toEqual(['Partner', 'Standard']);
        expect((store.quote ?? []).map((r) => r.name)).toEqual(['Q-1']);
        expect((store.account ?? []).map((r) => r.name)).toEqual(['Acme Corporation']);
    });
});
