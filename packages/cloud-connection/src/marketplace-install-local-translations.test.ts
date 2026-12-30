// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46793] The names an install writes a file's translations under, the item
 * of an earlier install it takes over, and the texts it takes away: the pure
 * half. Through the door in
 * `marketplace-install-local-customization-pair-install.test.ts`, and over two
 * booted stacks in
 * `packages/qa/dogfood/test/customization-pair-translations-46793.dogfood.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import type { PairInstallItem } from './marketplace-install-local-customization-pair.js';
import { replacedTranslationTexts, withEarlierItemsTakenOver, withTranslationsNamedAsStudioDoes } from './marketplace-install-local-translations.js';

const EARLIER = 'crm_custom_zh_cn';
const planned = (groups: Record<string, unknown>, locale = 'zh-CN', name = EARLIER): PairInstallItem =>
    ({ type: 'translation', name, path: `translations.${locale}`, item: { ...groups, name, locale } });
const named = (groups: Record<string, unknown>, locale?: string) => withTranslationsNamedAsStudioDoes([planned(groups, locale)]);

describe('withTranslationsNamedAsStudioDoes', () => {
    it('gives each thing Studio renames the item Studio writes, and keeps the other groups in one', () => {
        const lead = { label: '线索', fields: { title: { label: '标题' } } };
        const texts = {
            objects: { crm_lead: { ...lead, _views: { all: { label: '全部' }, my_open: { label: '我的' } } } },
            dashboards: { sales: { label: '销售' } }, reports: { won: { label: '赢单' } }, pages: { home: { label: '首页' } },
            datasets: { deals: { label: '交易' } }, apps: { crm: { navigation: { leads: { label: '线索' } } } },
            messages: { hello: '你好' }, picklists: { stage: { options: {} } },
        };
        const items = named(texts);
        expect(items.map(({ name, path }) => [name, path])).toEqual([
            ['crm_lead_fields_zh_cn', 'translations.zh-CN.objects.crm_lead'],
            ['crm_lead_all_view_zh_cn', 'translations.zh-CN.objects.crm_lead._views.all'],
            ['crm_lead_my_open_view_zh_cn', 'translations.zh-CN.objects.crm_lead._views.my_open'],
            ['sales_dashboard_zh_cn', 'translations.zh-CN.dashboards.sales'],
            ['won_report_zh_cn', 'translations.zh-CN.reports.won'],
            ['home_page_zh_cn', 'translations.zh-CN.pages.home'],
            ['deals_dataset_zh_cn', 'translations.zh-CN.datasets.deals'],
            ['crm_menu_zh_cn', 'translations.zh-CN.apps.crm'],
            [EARLIER, 'translations.zh-CN'],
        ]);
        const body = (name: string) => items.find((entry) => entry.name === name)!.item;
        expect(body('crm_lead_fields_zh_cn')).toEqual({ name: 'crm_lead_fields_zh_cn', locale: 'zh-CN', objects: { crm_lead: lead } });
        expect(body('crm_lead_all_view_zh_cn')).toEqual({
            name: 'crm_lead_all_view_zh_cn', locale: 'zh-CN', objects: { crm_lead: { _views: { all: { label: '全部' } } } },
        });
        expect(body(EARLIER)).toEqual({ name: EARLIER, locale: 'zh-CN', messages: texts.messages, picklists: texts.picklists });
    });

    it('two things whose names come out alike share one item, and neither text is lost', () => {
        const [first, ...others] = named({ objects: { crm_lead: { _views: { 'a.b': { label: '甲' }, a_b: { label: '乙' } } } } });
        expect(others).toEqual([]);
        expect(first!.name).toBe('crm_lead_a_b_view_zh_cn');
        expect(first!.item.objects).toEqual({ crm_lead: { _views: { 'a.b': { label: '甲' }, a_b: { label: '乙' } } } });
    });

    it.each([
        ['a language with no text writes nothing', {}, []],
        ['a rename made and then cleared writes nothing', { objects: { crm_lead: { fields: {} } } }, []],
        ['empty groups, blanks and empty word lists write nothing',
            { objects: { crm_lead: { label: '', _views: { all: {} } } }, apps: { crm: { navigation: { leads: { keywords: [] } } } }, messages: {} }, []],
        ['a thing with no text writes nothing beside one that has one', { objects: { crm_lead: { fields: {} } }, pages: { a: { label: '甲' } } },
            [['a_page_zh_cn', undefined]]],
        ['a value that is no text is kept for the save door', { pages: { a: { label: 5 }, b: null } },
            [['a_page_zh_cn', undefined], ['b_page_zh_cn', undefined]]],
        ['`overrides` beside no text is kept for the save door', { overrides: { package: 'x' } }, [[EARLIER, { package: 'x' }]]],
        ['`overrides` beside texts stands beside each', { overrides: { package: 'x' }, pages: { a: { label: '甲' }, b: { label: '乙' } } },
            [['a_page_zh_cn', { package: 'x' }], ['b_page_zh_cn', { package: 'x' }]]],
        ['a group that is no map is kept for the save door', { objects: 'no' }, [[EARLIER, undefined]]],
    ])('%s', (_what, groups, expected) => {
        expect(named(groups).map(({ name, item }) => [name, item.overrides])).toEqual(expected);
    });

    it('leaves an item of another type as it is', () => {
        const view: PairInstallItem = { type: 'view', name: 'crm_lead.all', path: 'viewItems[0]', item: { name: 'crm_lead.all' } };
        expect(withTranslationsNamedAsStudioDoes([view])).toEqual([view]);
    });
});

describe('withEarlierItemsTakenOver', () => {
    const lead = { objects: { crm_lead: { label: '线索' } } };
    const over = (groups: Record<string, unknown>, held: unknown[]) => withEarlierItemsTakenOver([planned(groups)], named(groups), held);

    it('takes over the item named after the package, emptied, last; no other', () => {
        const { items, takenOver } = over(lead, [{ name: 'zh_cn', locale: 'zh-CN' }, { name: EARLIER, locale: 'zh-CN', ...lead }]);
        expect(items.map(({ name }) => name)).toEqual(['crm_lead_fields_zh_cn', EARLIER]);
        expect(items[1]!.item).toEqual({ name: EARLIER, locale: 'zh-CN' });
        expect([...takenOver]).toEqual([EARLIER]);
    });

    it.each([
        ['none is held', lead, []],
        ['the file\'s bundle of the language is empty', {}, [{ name: EARLIER, locale: 'zh-CN', ...lead }]],
        ['the file holds a cleared rename alone', { objects: { crm_lead: { fields: {} } } }, [{ name: EARLIER, locale: 'zh-CN', ...lead }]],
        ['the held one is of another language by now', lead, [{ name: EARLIER, locale: 'ja-JP', ...lead }]],
        ['the file writes it itself', { ...lead, messages: { a: 'b' } }, [{ name: EARLIER, locale: 'zh-CN', ...lead }]],
    ])('takes over none where %s', (_what, groups, held) => {
        const { items, takenOver } = over(groups, held);
        expect(items).toEqual(named(groups));
        expect(takenOver.size).toBe(0);
    });
});

describe('replacedTranslationTexts', () => {
    it('a text the file gives in another of its items is not lost; one it gives in no item is, from any group', () => {
        const held = [{
            name: EARLIER, locale: 'zh-CN',
            objects: { crm_lead: { label: '旧', _views: { all: { label: '全部' } }, fields: { title: { label: '标题' } } } },
            apps: { crm: { navigation: { leads: { keywords: ['客户', '线索'] } } } },
        }];
        const groups = { objects: { crm_lead: { label: '线索', _views: { all: { label: '所有' } } } } };
        const { items } = withEarlierItemsTakenOver([planned(groups)], named(groups), held);
        expect(replacedTranslationTexts(items, held)).toEqual([{
            type: 'translation', name: EARLIER, locale: 'zh-CN',
            removed: [{ key: 'crm_lead.fields.title.label', held: '标题' }, { key: 'apps.crm.navigation.leads.keywords', held: '客户, 线索' }],
        }]);
    });

    it('a blank the file gives is no text, so the held one it replaces is named', () => {
        const held = [{ name: 'crm_lead_fields_zh_cn', locale: 'zh-CN', objects: { crm_lead: { label: '线索', pluralLabel: '' } } }];
        const items = named({ objects: { crm_lead: { label: '', fields: { title: { label: '标题' } } } } });
        expect(replacedTranslationTexts(items, held)).toEqual([
            { type: 'translation', name: 'crm_lead_fields_zh_cn', locale: 'zh-CN', removed: [{ key: 'crm_lead.label', held: '线索' }] },
        ]);
    });
});
