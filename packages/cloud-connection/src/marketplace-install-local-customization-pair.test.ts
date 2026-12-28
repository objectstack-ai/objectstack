// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D2 / D3] `planCustomizationPairInstall` — the pure walk of a
 * paired customization package's body into the items its install writes.
 *
 * Pinned:
 *  - the keys `GET /packages/:id/export` writes for a pair — `viewItems`, a
 *    collection (`dashboards`), `objectExtensions` — each become items of the
 *    canonical type, named as the export names them, in the registry's load
 *    order (an extension before a view that names its fields);
 *  - a `views:` container is saved under the object it binds;
 *  - the package's own keys (identity, base, deployment) are not items, and
 *    seed `data` is reported, not refused;
 *  - every key with no item form, a nameless item, a non-array collection and
 *    two items claiming one name are refused, every one of them at once;
 *  - [#43949] `translations` bundles are one `translation` item per language,
 *    named by the pair's namespace and the language, the bundles of one
 *    language merged in order.
 */

import { describe, it, expect } from 'vitest';
import {
    pairVersionGapNotice,
    pairVersionGaps,
    pairVersionGapNoticeOf,
    planCustomizationPairInstall,
    pairCarriedAccessAdjustments,
    type PairInstalledApp,
} from './marketplace-install-local-customization-pair.js';

const OVERRIDES = { package: 'com.example.showcase', basedOn: '0.1.0' };

/** What `GET /packages/com.example.showcase.custom/export` wrote, flat. */
function exportedPair(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        dashboards: [{ name: 'showcase_overview', label: 'Overview (ours)', overrides: OVERRIDES }],
        viewItems: [{ name: 'showcase_task.in_progress', label: 'In progress (ours)', overrides: OVERRIDES }],
        id: 'com.example.showcase.custom',
        name: 'ObjectStack Showcase (custom)',
        version: '0.1.0',
        namespace: 'showcase_custom',
        dependencies: { 'com.example.showcase': '^0' },
        ...extra,
    };
}

// [#43949] An administrator's translations of an installed app live in its
// pair, and the export carries them as bundles, one per item (a bundle names
// no item). The install writes each language back as one item named by the
// pair's namespace, so a second install saves over the same items and two
// items of one language keep every text.
describe('[#43949] planCustomizationPairInstall — translations are written as one item per language', () => {
    it('names each language\'s item by the pair\'s namespace, and merges two bundles of one language in order', () => {
        const plan = planCustomizationPairInstall(exportedPair({
            translations: [
                { 'zh-CN': { objects: { showcase_task: { label: '任务', fields: { title: { label: '标题' } } } } } },
                { 'zh-CN': { dashboards: { showcase_overview: { label: '概览' } }, objects: { showcase_task: { label: '待办' } } } },
                { 'ja-JP': { objects: { showcase_task: { label: 'タスク' } } } },
            ],
        }));
        expect(plan.ok, JSON.stringify(plan)).toBe(true);
        if (!plan.ok) return;
        const translations = plan.items.filter((i) => i.type === 'translation');
        expect(translations.map((i) => [i.name, i.path])).toEqual([
            ['showcase_custom_zh_cn', 'translations.zh-CN'],
            ['showcase_custom_ja_jp', 'translations.ja-JP'],
        ]);
        // Every text of both items survives; where both give one, the later
        // item's wins, as it did where they were served from.
        expect(translations[0]!.item).toEqual({
            name: 'showcase_custom_zh_cn',
            locale: 'zh-CN',
            objects: { showcase_task: { label: '待办', fields: { title: { label: '标题' } } } },
            dashboards: { showcase_overview: { label: '概览' } },
        });
        // Written after the items whose texts they give.
        expect(plan.items.map((i) => i.type).indexOf('translation')).toBeGreaterThan(plan.items.map((i) => i.type).indexOf('dashboard'));
    });

    it('names the same items on every install of the same body', () => {
        const body = exportedPair({ translations: [{ 'zh-CN': { objects: { showcase_task: { label: '任务' } } } }] });
        const names = (plan: ReturnType<typeof planCustomizationPairInstall>) =>
            (plan.ok ? plan.items.filter((i) => i.type === 'translation').map((i) => i.name) : plan.problems);
        expect(names(planCustomizationPairInstall(body))).toEqual(['showcase_custom_zh_cn']);
        expect(names(planCustomizationPairInstall(structuredClone(body)))).toEqual(['showcase_custom_zh_cn']);
    });

    it('refuses translations in a body that declares no namespace, and a bundle that is not one', () => {
        const plan = planCustomizationPairInstall(exportedPair({ namespace: undefined, translations: [{ 'zh-CN': {} }] }));
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        expect(plan.problems).toEqual([
            "`translations` is written as one translation item per language, named after the package's `namespace`, and the body declares none",
        ]);
        const shaped = planCustomizationPairInstall(exportedPair({ translations: ['zh-CN'] }));
        expect(shaped.ok).toBe(false);
        if (shaped.ok) return;
        expect(shaped.problems).toEqual(['`translations[0]` is not a translation bundle (a map of locale to translations)']);
    });
});

describe('planCustomizationPairInstall — the items of an exported pair', () => {
    it('reads every item the export carries, typed and named as the export writes them, in load order', () => {
        const plan = planCustomizationPairInstall(exportedPair({
            objectExtensions: [{ extend: 'showcase_task', fields: { showcase_custom_flag: { type: 'boolean' } } }],
        }));
        expect(plan.ok).toBe(true);
        if (!plan.ok) return;
        expect(plan.items.map((i) => [i.type, i.name, i.path])).toEqual([
            ['object_extension', 'showcase_task', 'objectExtensions[0]'],
            ['view', 'showcase_task.in_progress', 'viewItems[0]'],
            ['dashboard', 'showcase_overview', 'dashboards[0]'],
        ]);
        expect(plan.items[1]!.item).toEqual({ name: 'showcase_task.in_progress', label: 'In progress (ours)', overrides: OVERRIDES });
        expect(plan.carriesSeedData).toBe(false);
    });

    it('saves a `views:` container under the object it binds', () => {
        const plan = planCustomizationPairInstall(exportedPair({
            viewItems: undefined,
            views: [{ list: { type: 'grid', data: { provider: 'object', object: 'showcase_task' }, columns: ['title'] } }],
        }));
        expect(plan.ok).toBe(true);
        if (!plan.ok) return;
        expect(plan.items.find((i) => i.type === 'view')).toMatchObject({ name: 'showcase_task', path: 'views[0]' });
    });

    it('treats the package\'s own keys as no items, and reports seed `data` without refusing it', () => {
        const plan = planCustomizationPairInstall(exportedPair({
            label: 'Showcase (custom)',
            data: [{ object: 'showcase_task', records: [{ title: 'First' }] }],
        }));
        expect(plan.ok).toBe(true);
        if (!plan.ok) return;
        expect(plan.items).toHaveLength(2);
        expect(plan.carriesSeedData).toBe(true);
    });

    it('ignores an empty collection', () => {
        const plan = planCustomizationPairInstall(exportedPair({ reports: [] }));
        expect(plan.ok).toBe(true);
    });

    it('refuses every key with no item form, every nameless item and every duplicate, at once', () => {
        const plan = planCustomizationPairInstall(exportedPair({
            functions: [{ name: 'showcase_run', handler: 'x' }],
            unclassifiedKey: { anything: true },
            reports: { not: 'an array' },
            apps: [{ label: 'no name' }],
            dashboards: [
                { name: 'showcase_overview', overrides: OVERRIDES },
                { name: 'showcase_overview', overrides: OVERRIDES },
            ],
        }));
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        const text = plan.problems.join('\n');
        expect(text).toContain('`functions` is not part of a paired customization package');
        expect(text).toContain('`unclassifiedKey` is not part of a paired customization package');
        expect(text).toContain('`reports` is not an array of report definitions');
        expect(text).toContain('`apps[0]` has no name');
        expect(text).toContain("two items claim dashboard 'showcase_overview' (`dashboards[0]` and `dashboards[1]`)");
        expect(plan.problems).toHaveLength(5);
    });

    it('keys an email template by its locale: two locales are two items, one locale twice is refused', () => {
        const two = planCustomizationPairInstall(exportedPair({
            emailTemplates: [
                { name: 'showcase_welcome', locale: 'en-US', subject: 'Ours', overrides: OVERRIDES },
                { name: 'showcase_welcome', locale: 'fr-FR', subject: 'Bienvenue' },
            ],
        }));
        expect(two.ok).toBe(true);
        const twice = planCustomizationPairInstall(exportedPair({
            emailTemplates: [
                { name: 'showcase_welcome', locale: 'fr-FR', subject: 'A' },
                { name: 'showcase_welcome', locale: 'fr-FR', subject: 'B' },
            ],
        }));
        expect(twice.ok).toBe(false);
        if (twice.ok) return;
        expect(twice.problems).toEqual([
            "two items claim email_template 'showcase_welcome' (locale 'fr-FR') (`emailTemplates[0]` and `emailTemplates[1]`)",
        ]);
    });

    it('refuses an object extension that names no object', () => {
        const plan = planCustomizationPairInstall(exportedPair({ objectExtensions: [{ fields: {} }] }));
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        expect(plan.problems).toEqual(['`objectExtensions[0]` has no name']);
    });

    // [#39536] The pair's `picklist_extension` items travel as its
    // `picklistExtensions`; the install writes each one back as that item,
    // named by the list it extends, before the objects whose fields resolve it.
    it('reads a picklist extension as a `picklist_extension` item named by its list', () => {
        const entry = { extend: 'lead_source', options: [{ label: 'Trade show', value: 'trade_show__c' }] };
        const plan = planCustomizationPairInstall(exportedPair({
            picklistExtensions: [entry],
            objectExtensions: [{ extend: 'showcase_task', fields: { showcase_custom_flag: { type: 'boolean' } } }],
        }));
        expect(plan.ok, JSON.stringify(plan)).toBe(true);
        if (!plan.ok) return;
        expect(plan.items.map((i) => [i.type, i.name, i.path]).slice(0, 2)).toEqual([
            ['picklist_extension', 'lead_source', 'picklistExtensions[0]'],
            ['object_extension', 'showcase_task', 'objectExtensions[0]'],
        ]);
        expect(plan.items[0]!.item).toEqual(entry);
    });

    it('refuses a picklist extension that names no list', () => {
        const plan = planCustomizationPairInstall(exportedPair({ picklistExtensions: [{ options: [{ label: 'X', value: 'x__c' }] }] }));
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        expect(plan.problems).toEqual(['`picklistExtensions[0]` has no name']);
    });

    // [#41796, ADR-0168 D3.2] …and its `position_extension` items travel as
    // its `positionExtensions`, but an app's position is adjusted only in
    // Setup: a body carrying any is refused whole, naming each position, before
    // anything is written (the save door would refuse each item).
    it('refuses a body carrying position extensions, naming each position and Setup', () => {
        const entry = { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }], removeSets: ['crm_quote_user'] };
        const plan = planCustomizationPairInstall(exportedPair({ positionExtensions: [entry, { removeSets: ['crm_quote_user'] }] }));
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        expect(plan.problems).toHaveLength(1);
        expect(plan.problems[0]).toContain("`positionExtensions` carries adjustments of the app's positions ('crm_sales_rep', ?)");
        expect(plan.problems[0]).toContain('Setup → Positions');
    });

    it('CONTROL: an empty `positionExtensions` carries nothing and installs the rest', () => {
        const plan = planCustomizationPairInstall(exportedPair({ positionExtensions: [] }));
        expect(plan.ok, JSON.stringify(plan)).toBe(true);
        if (!plan.ok) return;
        expect(plan.items.filter((i) => i.type === 'position_extension')).toEqual([]);
    });

    // [#41797, ADR-0168 D3.3] …and its `permission_extension` items travel as
    // its `permissionExtensions`, but an app's permission set is adjusted only
    // in Setup: a body carrying any is refused whole, naming each set, before
    // anything is written (the save door would refuse each item).
    it('refuses a body carrying permission extensions, naming each set and Setup', () => {
        const entry = { extend: 'crm_sales_user', package: 'com.example.crm', objects: { crm_account: { allowExport: false } } };
        const other = { extend: 'crm_member', package: 'com.example.crm', objects: { crm_case: { allowRead: false } } };
        const plan = planCustomizationPairInstall(exportedPair({ permissionExtensions: [entry, other] }));
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        expect(plan.problems).toHaveLength(1);
        expect(plan.problems[0]).toContain("`permissionExtensions` carries adjustments of the app's permission sets ('crm_sales_user', 'crm_member')");
        expect(plan.problems[0]).toContain('Setup → Permission sets');
    });

    it('CONTROL: an empty `permissionExtensions` carries nothing and installs the rest', () => {
        const plan = planCustomizationPairInstall(exportedPair({ permissionExtensions: [] }));
        expect(plan.ok, JSON.stringify(plan)).toBe(true);
        if (!plan.ok) return;
        expect(plan.items.filter((i) => i.type === 'permission_extension')).toEqual([]);
    });
});

// [ADR-0168 D3] The access adjustments a body carries that an install does
// not take as they are: the one answer the planner's two refusals read and
// `os package export` reads to keep such a package off its install lines.
describe('pairCarriedAccessAdjustments — the adjustments no install takes as they are', () => {
    it('names the permission sets, the positions, and the objects whose default visibility a body carries', () => {
        const body = exportedPair({
            permissionExtensions: [{ extend: 'crm_sales_user', objects: { crm_account: { allowExport: false } } }, { objects: {} }],
            objectExtensions: [
                { extend: 'crm_account', sharingModel: 'private' },
                { extend: 'crm_case', fields: { tier: { type: 'text' } } },
                { extend: 'crm_lead', sharingModel: null },
                { extend: 'crm_quote', sharingModel: 'public_read' },
            ],
            positionExtensions: [{ extend: 'crm_rep', addSets: [{ name: 'crm_sales_user' }] }],
        });
        expect(pairCarriedAccessAdjustments(body)).toEqual([
            { key: 'permissionExtensions', kind: 'permission_set', names: ['crm_sales_user', undefined], refusal: 'always' },
            { key: 'objectExtensions', kind: 'default_visibility', names: ['crm_account', 'crm_quote'], refusal: 'unless_held' },
            { key: 'positionExtensions', kind: 'position', names: ['crm_rep'], refusal: 'always' },
        ]);
    });

    it('CONTROL: a body with none, empty adjustment lists, or object extensions without `sharingModel` answers nothing', () => {
        expect(pairCarriedAccessAdjustments(exportedPair())).toEqual([]);
        expect(pairCarriedAccessAdjustments(exportedPair({
            permissionExtensions: [],
            positionExtensions: [],
            objectExtensions: [{ extend: 'crm_case', fields: { tier: { type: 'text' } } }, { extend: 'crm_lead', sharingModel: null }],
        }))).toEqual([]);
    });

    // The door's two refusals read this answer: their sentences, whole, as
    // they were before the answer was shared.
    it('the door still refuses both keys with the same sentences', () => {
        const plan = planCustomizationPairInstall(exportedPair({
            permissionExtensions: [{ extend: 'crm_sales_user' }, { objects: {} }],
            positionExtensions: [{ extend: 'crm_rep' }],
        }));
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        expect(plan.problems).toEqual([
            "`permissionExtensions` carries adjustments of the app's permission sets ('crm_sales_user', ?), and an app's "
                + 'permission set is adjusted only in Setup → Permission sets, which refuses what the set\'s audience may not '
                + 'hold, asks to confirm a widening and records the change: install the package without '
                + '`permissionExtensions`, then make the same adjustments there',
            "`positionExtensions` carries adjustments of the app's positions ('crm_rep'), and an app's "
                + 'position is adjusted only in Setup → Positions, which shows who gains or loses access before the change is '
                + 'saved and records the change: install the package without `positionExtensions`, then make the same adjustments there',
        ]);
    });

    it('CONTROL: an object extension carrying `sharingModel` is no refusal of the planner (the arrangement judge asks the target)', () => {
        const plan = planCustomizationPairInstall(exportedPair({ objectExtensions: [{ extend: 'showcase_task', sharingModel: 'private' }] }));
        expect(plan.ok, JSON.stringify(plan)).toBe(true);
    });
});

// [S43, ruling A] An adjustment that names content the app installed here
// lacks is refused as before; the refusal names the version gap. The door
// reads, against the real engine, in `…-customization-pair-install.test.ts`.
describe('pairVersionGaps / pairVersionGapNotice — what the installed app lacks, and the sentence', () => {
    /** The app at 4.0.0: object `crm_account` (field `name`), set `crm_sales_user`, position `crm_rep`. */
    const app: PairInstalledApp = {
        version: '4.0.0',
        hasObject: (n) => n === 'crm_account',
        hasField: (o, f) => o === 'crm_account' && f === 'name',
        hasPermissionSet: (n) => n === 'crm_sales_user',
        hasPosition: (n) => n === 'crm_rep',
    };

    it('names a set, a cell\'s object and field, a position, an added set and an extended object the app lacks', () => {
        const gaps = pairVersionGaps({
            permissionExtensions: [
                { extend: 'crm_forecast_user', package: 'com.example.crm', basedOn: '4.1.0', objects: { crm_forecast: { allowRead: true } } },
                { extend: 'crm_sales_user', package: 'com.example.crm', basedOn: '4.1.0', fields: { 'crm_account.tier': { readable: false } } },
            ],
            positionExtensions: [{ extend: 'crm_manager', addSets: [{ name: 'crm_forecast_user', package: 'com.example.crm' }] }],
            objectExtensions: [{ extend: 'crm_forecast', sharingModel: 'private' }],
        }, app);
        expect(gaps).toEqual([
            { type: 'object_extension', name: 'crm_forecast', path: 'objectExtensions[0]', missing: ['crm_forecast'] },
            { type: 'permission_extension', name: 'crm_forecast_user', path: 'permissionExtensions[0]', missing: ['crm_forecast_user', 'crm_forecast'], basedOn: '4.1.0' },
            { type: 'permission_extension', name: 'crm_sales_user', path: 'permissionExtensions[1]', missing: ['crm_account.tier'], basedOn: '4.1.0' },
            { type: 'position_extension', name: 'crm_manager', path: 'positionExtensions[0]', missing: ['crm_manager', 'crm_forecast_user'] },
        ]);
    });

    it('a field patch on a field the extended object lacks names `object.field`; one on a field it has, or on an absent object, adds none', () => {
        expect(pairVersionGaps({
            objectExtensions: [
                { extend: 'crm_account', basedOn: '4.1.0', fieldPatches: { tier: { label: 'Tier' }, name: { label: 'Account name' } } },
                { extend: 'crm_forecast', fieldPatches: { amount: { label: 'Amount' } } },
            ],
        }, app)).toEqual([
            { type: 'object_extension', name: 'crm_account', path: 'objectExtensions[0]', missing: ['crm_account.tier'], basedOn: '4.1.0' },
            { type: 'object_extension', name: 'crm_forecast', path: 'objectExtensions[1]', missing: ['crm_forecast'] },
        ]);
        expect(pairVersionGaps({ objectExtensions: [{ extend: 'crm_account', fieldPatches: { name: { label: 'Account name' } } }] }, app)).toEqual([]);
    });

    it('another package\'s set, named by its `package`, is not the app\'s version gap; the app\'s own is', () => {
        const own: PairInstalledApp = { ...app, id: 'com.example.crm' };
        expect(pairVersionGaps({
            permissionExtensions: [{ extend: 'showcase_contributor', package: 'com.example.showcase', basedOn: '4.1.0', objects: { crm_forecast: { allowRead: true } } }],
            positionExtensions: [{ extend: 'crm_rep', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] }],
        }, own)).toEqual([]);
        // CONTROL: the same rows naming the app's own package are its gap.
        expect(pairVersionGaps({
            permissionExtensions: [{ extend: 'crm_forecast_user', package: 'com.example.crm', basedOn: '4.1.0' }],
            positionExtensions: [{ extend: 'crm_rep', addSets: [{ name: 'crm_forecast_user', package: 'com.example.crm' }] }],
        }, own)).toEqual([
            { type: 'permission_extension', name: 'crm_forecast_user', path: 'permissionExtensions[0]', missing: ['crm_forecast_user'], basedOn: '4.1.0' },
            { type: 'position_extension', name: 'crm_rep', path: 'positionExtensions[0]', missing: ['crm_forecast_user'] },
        ]);
    });

    it('a registry reading that throws names no gap: the notice is absent, never an error', () => {
        const registry = { getPackage: () => { throw new Error('registry offline'); } };
        expect(pairVersionGapNoticeOf(registry, 'com.example.crm', { permissionExtensions: [{ extend: 'crm_forecast_user' }] })).toBeUndefined();
    });

    it('CONTROL: rows naming only what the app has are no gap', () => {
        expect(pairVersionGaps({
            permissionExtensions: [{ extend: 'crm_sales_user', package: 'com.example.crm', basedOn: '4.1.0', objects: { crm_account: { allowExport: false } }, fields: { 'crm_account.name': { editable: false } } }],
            positionExtensions: [{ extend: 'crm_rep', addSets: [{ name: 'crm_sales_user' }] }],
            objectExtensions: [{ extend: 'crm_account', sharingModel: 'private' }],
        }, app)).toEqual([]);
    });

    it('CONTROL: a row made on the installed version or an older one names what the app dropped, which no upgrade brings back', () => {
        const row = (basedOn: string) => ({ permissionExtensions: [{ extend: 'crm_forecast_user', package: 'com.example.crm', basedOn }] });
        expect(pairVersionGaps(row('4.0.0'), app)).toEqual([]);
        expect(pairVersionGaps(row('3.9.2'), app)).toEqual([]);
        expect(pairVersionGaps(row('4.0.1'), app)).toHaveLength(1);
    });

    it('a row made on a newer version: the sentence names both versions, what is missing, and to upgrade first', () => {
        const notice = pairVersionGapNotice(pairVersionGaps({
            permissionExtensions: [
                { extend: 'crm_forecast_user', package: 'com.example.crm', basedOn: '4.1.0' },
                { extend: 'crm_pipeline_user', package: 'com.example.crm', basedOn: '4.2.0' },
            ],
        }, app), app.version)!;
        expect(notice).toMatchObject({
            installedVersion: '4.0.0',
            madeOnVersion: '4.2.0',
            key: 'messages.securityPairInstallVersionGapNewer',
            params: { installed: '4.0.0', madeOn: '4.2.0', missing: "'crm_forecast_user', 'crm_pipeline_user'" },
        });
        expect(notice.describe).toBe('This customization was made on version 4.2.0 of the app; version 4.0.0 is installed '
            + "here and does not have 'crm_forecast_user', 'crm_pipeline_user'. Upgrade the app first, to 4.2.0 or later.");
    });

    it('a row that records no version: the sentence says the installed version lacks it, and to upgrade first', () => {
        const notice = pairVersionGapNotice(pairVersionGaps({ objectExtensions: [{ extend: 'crm_forecast', sharingModel: 'private' }] }, app), '4.0.0')!;
        expect(notice.key).toBe('messages.securityPairInstallVersionGapMissing');
        expect(notice).not.toHaveProperty('madeOnVersion');
        expect(notice.describe).toBe("The app version installed here (4.0.0) does not have 'crm_forecast', which this "
            + 'customization points at. Upgrade the app first, to a version that has it.');
    });

    it('CONTROL: no gap, no notice', () => {
        expect(pairVersionGapNotice([], '4.0.0')).toBeUndefined();
    });

});
