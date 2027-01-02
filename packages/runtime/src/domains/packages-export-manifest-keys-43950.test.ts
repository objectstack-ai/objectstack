// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43950] `GET /packages/:id/export` carries every manifest key an install
 * reads, or names it in `leftOut` with a reason: before, the menu entries a
 * package adds to other apps, its type, install modes, version ranges and
 * languages were dropped, and nothing in the answer said so.
 *
 * Pinned here, on the real dispatcher over a registry and protocol double:
 *  - every live key of `ManifestSchema` and of the stack definition has a
 *    decision: a key added to either is red here until somebody decides;
 *  - each carried key arrives as the record declares it, and the answer parses;
 *  - each key left out is named once, and no byte of its value is in the answer.
 *
 * The round trip over two servers is
 * `packages/qa/dogfood/test/package-export-manifest-keys-43950.dogfood.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
// `standalone-stack.ts` imports it dynamically; loaded here, at collection, and not inside a case's time limit.
import '@objectstack/metadata';
import { ObjectStackDefinitionSchema } from '@objectstack/spec';
import { PackageExportManifestSchema } from '@objectstack/spec/api';
import { ManifestSchema } from '@objectstack/spec/kernel';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import { ASSEMBLED_VIEW_ITEMS_KEY } from '@objectstack/spec/ui';
import { HttpDispatcher } from '../http-dispatcher.js';
import { packageExportKeyRouteOf } from '../package-export-content.js';

const APP = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const IDENTITY = { name: 'crm', version: '1.0.0' };

async function exported(manifest: Record<string, unknown>, id = APP): Promise<Record<string, any>> {
    const row = { id, source: 'marketplace', enabled: true, manifest: { id, ...IDENTITY, ...manifest } };
    const registry = { getPackage: vi.fn(() => row), getAllPackages: vi.fn(() => [row]) };
    const protocol = {
        getMetaItemsPerPackage: vi.fn(async () => ({ items: [] })),
        getMetaItems: vi.fn(async () => ({ items: [] })),
    };
    const kernel: any = {
        context: { getService: (name: string) => (name === 'objectql' ? { registry } : name === 'protocol' ? protocol : null) },
    };
    const who: any = { request: {}, environmentId: 'platform', executionContext: { isSystem: true } };
    const { response } = await new HttpDispatcher(kernel).handlePackages(`/${encodeURIComponent(id)}/export`, 'GET', undefined, {}, who) as any;
    expect(response?.status, JSON.stringify(response?.body)).toBe(200);
    const answer = JSON.parse(JSON.stringify(response.body.data));
    const parsed = PackageExportManifestSchema.safeParse(answer);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    return answer;
}

/** What the answer holds beside the package's identity. */
async function beside(manifest: Record<string, unknown>, id = APP): Promise<Record<string, any>> {
    const { id: _id, name: _name, version: _version, ...rest } = await exported(manifest, id);
    return rest;
}

const shapeOf = (schema: unknown) => (schema as { shape: Record<string, { description?: string }> }).shape;
const live = (schema: unknown): string[] => Object.entries(shapeOf(schema))
    .filter(([key, declared]) => !(key in PLURAL_TO_SINGULAR) && key !== ASSEMBLED_VIEW_ITEMS_KEY
        && !/^\[REMOVED\]/.test(String(declared.description ?? '')))
    .map(([key]) => key);

const MENU = [
    { app: 'sales', group: 'grp_deals', priority: 210, items: [{ id: 'nav_crm', type: 'object', objectName: 'crm_deal', label: 'Deals' }] },
    { app: 'support', items: [{ id: 'nav_crm_far', type: 'url', url: 'https://example.com', label: 'Site' }] },
];

/** One legal value of each key the export copies. */
const DECLARED: Record<string, unknown> = {
    type: 'app',
    scope: 'project',
    description: 'Deals and customers',
    defaultDatasource: 'crm_store',
    engines: { protocol: '^18', platform: '>=18.0.0' },
    engine: { objectstack: '>=3.0.0' },
    installModes: ['managed', 'unmanaged'],
    i18n: { defaultLocale: 'zh-CN', supportedLocales: ['en', 'zh-CN'], sourceLocale: 'en' },
    contributes: { kinds: [{ id: 'crm.kind', description: 'A kind' }] },
    navigationContributions: MENU,
};

/** One value of each key the export never writes, every one holding the marker. */
const MARK = 'must-not-travel';
const LEFT_OUT: Record<string, [value: unknown, entry: Record<string, unknown>]> = {
    functions: [{ syncDeals: MARK, closeDeal: { handler: MARK, effect: 'writes' } }, { count: 2, names: ['closeDeal', 'syncDeals'], reason: 'code' }],
    onEnable: [MARK, { count: 1, reason: 'code' }],
    plugins: [[{ name: MARK }], { count: 1, reason: 'code' }],
    runtimeModule: [`/home/${MARK}/objectstack-runtime.mjs`, { count: 1, reason: 'code' }],
    main: [`/srv/${MARK}/index.mjs`, { count: 1, reason: 'code' }],
    runtime: ['node', { count: 1, reason: 'code' }],
    packaging: ['bundled', { count: 1, reason: 'code' }],
    integrity: [{ 'dist/index.mjs': `sha256-${MARK}` }, { count: 1, reason: 'code' }],
    requires: [['email', 'ai', MARK], { count: 3, names: ['ai', 'email'], reason: 'deployment_settings' }],
    datasourceMapping: [[{ default: true, datasource: MARK }], { count: 1, reason: 'deployment_settings' }],
    api: [{ basePath: MARK }, { count: 1, reason: 'deployment_settings' }],
    server: [{ host: MARK }, { count: 1, reason: 'deployment_settings' }],
    appName: [MARK, { count: 1, reason: 'deployment_settings' }],
    email: [{ apiKey: MARK }, { count: 1, reason: 'deployment_settings' }],
    sms: [{ token: MARK }, { count: 1, reason: 'deployment_settings' }],
    push: [{ key: MARK }, { count: 1, reason: 'deployment_settings' }],
    tiers: [[MARK], { count: 1, reason: 'deployment_settings' }],
    devHint: [MARK, { count: 1, reason: 'deployment_settings' }],
    devLogins: [[{ email: 'a@example.com', password: MARK }], { count: 1, reason: 'deployment_settings' }],
    demoStaff: [[{ email: 'b@example.com', name: MARK }], { count: 1, reason: 'deployment_settings' }],
    devPlugins: [[MARK], { count: 1, reason: 'code' }],
    upgradeScripts: [[{ name: MARK, body: { language: 'js', source: MARK } }], { count: 1, reason: 'code' }],
    syncable: [true, { count: 1, reason: 'not_supported' }],
};

/**
 * The keys whose own row gives the reason of the arm for undecided keys.
 * `syncable` (ADR-0171 D1): the package's own declaration, which no install reads.
 */
const ROW_SAYS_NOT_SUPPORTED: ReadonlySet<string> = new Set(['syncable']);

describe('[#43950] every manifest key has a decision', () => {
    it.each([['ManifestSchema', ManifestSchema], ['ObjectStackDefinitionSchema', ObjectStackDefinitionSchema]] as const)(
        'no live key of %s falls to the arm for a key nobody decided',
        (_name, schema) => {
            const undecided = live(schema).filter((key) => {
                const decided = packageExportKeyRouteOf(key);
                // `packages` is the envelope of a whole artifact: no package's own record holds it.
                return key !== 'packages' && !ROW_SAYS_NOT_SUPPORTED.has(key) && decided?.route === 'left_out' && decided.reason === 'not_supported';
            });
            expect(undecided, 'decide each in MANIFEST_KEY_ROUTES (package-export-content.ts): is it safe to write, and does an install read it?').toEqual([]);
        },
    );

    it('this file holds one value of every key that is copied and of every key that is left out', () => {
        const keys = [...new Set([...live(ManifestSchema), ...live(ObjectStackDefinitionSchema)])];
        const by = (route: string) => keys.filter((key) => {
            const decided = packageExportKeyRouteOf(key);
            return decided?.route === route && (ROW_SAYS_NOT_SUPPORTED.has(key) || !(decided.route === 'left_out' && decided.reason === 'not_supported'));
        }).sort();
        expect(Object.keys(DECLARED).sort()).toEqual(by('declared'));
        expect(Object.keys(LEFT_OUT).sort()).toEqual(by('left_out'));
    });

    it('every copied key is one the answer declares, so its value has a judge', () => {
        expect(Object.keys(DECLARED).filter((key) => !(key in PackageExportManifestSchema.shape))).toEqual([]);
    });

    it('a collection of items is decided by its type, and a key no row knows is left out', () => {
        expect(packageExportKeyRouteOf('objects')).toBeUndefined();
        expect(packageExportKeyRouteOf(ASSEMBLED_VIEW_ITEMS_KEY)).toBeUndefined();
        for (const key of ['aLaterKey', 'constructor', '__proto__']) {
            expect(packageExportKeyRouteOf(key), key).toEqual({ route: 'left_out', reason: 'not_supported' });
        }
    });
});

describe('[#43950] what an install reads is carried as declared', () => {
    it.each(Object.entries(DECLARED))('%s', async (key, value) => {
        expect(ManifestSchema.shape[key as keyof typeof ManifestSchema.shape]?.safeParse(value).success ?? key === 'i18n', 'a legal value').toBe(true);
        expect(await beside({ [key]: value })).toEqual({ [key]: value });
    });

    it('all of them together, and a record that declares none gets none', async () => {
        expect(await beside(DECLARED)).toEqual(DECLARED);
        expect(await beside({})).toEqual({});
        expect(await beside({ installModes: undefined, engines: null, navigationContributions: [], contributes: {} })).toEqual({});
    });

    it('a menu entry of an older version is carried, without the marks of this server', async () => {
        const older = [{ app: 'sales', retired_key: 1, items: [], _packageId: APP }, null];
        expect((await beside({ navigationContributions: older })).navigationContributions).toEqual([{ app: 'sales', retired_key: 1, items: [] }, null]);
    });
});

describe('[#43950] what does not travel is named, and none of it is written', () => {
    it.each(Object.entries(LEFT_OUT))('%s', async (key, [value, entry]) => {
        const answer = await beside({ [key]: value });
        expect(answer).toEqual({ leftOut: [{ type: key, ...entry }] });
        expect(JSON.stringify(answer)).not.toContain(MARK);
    });

    it('the functions of a package written as a list are named by their names', async () => {
        const functions = [{ name: 'syncDeals', handler: MARK }, { name: 'closeDeal', handler: MARK }];
        expect(await beside({ functions })).toEqual({ leftOut: [{ type: 'functions', count: 2, names: ['closeDeal', 'syncDeals'], reason: 'code' }] });
    });

    it('`permissions` in the form a plugin asks with is named; the permission sets are items', async () => {
        expect(await beside({ permissions: { network: [MARK] } })).toEqual({ leftOut: [{ type: 'permissions', count: 1, reason: 'code' }] });
        expect(await beside({ permissions: [{ name: 'crm_read' }] })).toEqual({});
    });

    it.each([
        ['a key nobody knows', { aLaterKey: { secret: MARK } }, 'aLaterKey'],
        ['an unknown key inside a declared one', { engines: { protocol: '^18', token: MARK } }, 'engines'],
        ['a value outside the closed list', { type: MARK }, 'type'],
        ['a retired part of `contributes`', { contributes: { commands: [MARK] } }, 'contributes'],
    ])('%s is named and not written', async (_label, manifest, type) => {
        const answer = await beside(manifest);
        expect(answer).toEqual({ leftOut: [{ type, count: 1, reason: 'not_supported' }] });
        expect(JSON.stringify(answer)).not.toContain(MARK);
    });

    it('an empty value names nothing, and neither does a mark of this server', async () => {
        expect(await beside({ functions: {}, plugins: [], requires: [], devHint: '', _packageId: APP, _source: 'x' })).toEqual({});
    });

    it('`syncable: false` says what its absence says, so it is not named', async () => {
        expect(await beside({ syncable: false })).toEqual({});
    });
});

describe('[#43950] a customization package', () => {
    it('names the menu entries and kinds its install refuses, and carries the rest', async () => {
        const pair = { namespace: 'crm_custom', dependencies: { [APP]: '^1' } };
        expect(await beside({ ...pair, type: 'app', scope: 'project', navigationContributions: MENU, contributes: DECLARED.contributes }, PAIR)).toEqual({
            ...pair,
            type: 'app',
            scope: 'project',
            leftOut: [
                { type: 'navigationContributions', count: 2, reason: 'customization_package' },
                { type: 'contributes', count: 1, reason: 'customization_package' },
            ],
        });
    });
});
