// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The 工作队列 and 队列成员 pages read in Chinese on a zh-CN console.
 *
 * Setup's Queues and Queue Members pages draw their title, the 新建 button
 * (「新建」 + the object label), the list columns and every form field's
 * label and help from the served translation of `sys_queue` and
 * `sys_queue_member`. This package's bundle carried its three sharing objects
 * only, so both pages fell back to the English object metadata and the button
 * read 「新建Queue」. This pins what the bundle serves for both objects.
 */

import { describe, expect, it } from 'vitest';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { SharingTranslations } from './index.js';
import { SysQueue, SysQueueMember } from '../objects/index.js';

type FieldCopy = { label?: string; help?: string; options?: Record<string, string> };
type ObjectCopy = { label?: string; pluralLabel?: string; description?: string; fields?: Record<string, FieldCopy> };

const HAN = /[一-鿿]/;

describe('queue pages: the served zh-CN bundle translates sys_queue and sys_queue_member', () => {
  const zhCN = (SharingTranslations['zh-CN'] as { objects: Record<string, ObjectCopy> }).objects;

  it('names the two objects 工作队列 and 队列成员', () => {
    expect(zhCN.sys_queue?.label).toBe('工作队列');
    expect(zhCN.sys_queue?.pluralLabel).toBe('工作队列');
    expect(zhCN.sys_queue_member?.label).toBe('队列成员');
    expect(zhCN.sys_queue_member?.pluralLabel).toBe('队列成员');
  });

  for (const schema of [SysQueue, SysQueueMember]) {
    it(`${schema.name}: the page description and every field label and help are Chinese`, () => {
      const copy = zhCN[schema.name];
      expect(copy?.description ?? '').toMatch(HAN);
      for (const [field, def] of Object.entries(schema.fields as Record<string, { description?: string }>)) {
        expect(copy?.fields?.[field]?.label ?? '', `${schema.name}.${field}.label`).toMatch(HAN);
        if (def.description) {
          expect(copy?.fields?.[field]?.help ?? '', `${schema.name}.${field}.help`).toMatch(HAN);
        }
      }
    });
  }

  it('sys_queue_member: every member type option is Chinese', () => {
    const options = zhCN.sys_queue_member?.fields?.recipient_type?.options ?? {};
    expect(Object.keys(options).sort()).toEqual(
      ['business_unit', 'position', 'team', 'unit_and_subordinates', 'user'],
    );
    for (const [value, label] of Object.entries(options)) expect(label, value).toMatch(HAN);
  });
});

/**
 * The Setup menu entry and the page it opens call queues by one name.
 *
 * Setup's routing group lists the entry `nav_queues` (contributed by this
 * package, labelled in `@objectstack/platform-objects`' app bundles), and the
 * page it opens is headed by `sys_queue`'s plural label from this package's
 * bundle. The menu took 「工作队列」 and its counterparts when Setup's
 * navigation was regrouped, while the page kept 「队列」, so an admin clicked
 * one name and landed on another; the page now takes the menu's name. Each
 * locale is read from the bundle it is served from, the menu's and the page's,
 * and the two must be the same string, English included: a rename of the
 * English menu entry moves `sys_queue`'s source label in the same change.
 */
describe('queue pages: the Setup menu entry and the page heading use one name', () => {
  type NavCopy = { apps?: { setup?: { navigation?: Record<string, { label?: string }> } } };
  const menu = (locale: string): string | undefined =>
    (SetupAppTranslations[locale] as NavCopy | undefined)?.apps?.setup?.navigation?.nav_queues?.label;
  const heading = (locale: string): string | undefined =>
    (SharingTranslations[locale] as { objects?: Record<string, ObjectCopy> } | undefined)?.objects?.sys_queue?.pluralLabel;

  it('both bundles serve the same locales', () => {
    expect(Object.keys(SharingTranslations).sort()).toEqual(Object.keys(SetupAppTranslations).sort());
  });

  it.each(Object.keys(SharingTranslations))('%s: the menu entry reads as the page heading', (locale) => {
    expect(menu(locale), `${locale} menu label`).toBeTruthy();
    expect({ locale, heading: heading(locale) }).toEqual({ locale, heading: menu(locale) });
  });

  it('the page names one queue in the singular form of the same name', () => {
    const zhCN = (SharingTranslations['zh-CN'] as { objects: Record<string, ObjectCopy> }).objects;
    expect(zhCN.sys_queue?.label).toBe(menu('zh-CN'));
  });
});

/**
 * The 共享明细 entry and the page it opens call record shares by one name.
 *
 * Setup's access-control group lists `nav_record_shares` (contributed by this
 * package, labelled in `@objectstack/platform-objects`' app bundles); the page
 * it opens is the `sys_record_share` list, headed by that object's plural label
 * from this package's bundle. The menu took 「共享明细」 / 「共用明細」 when
 * Setup's navigation was regrouped while the page kept 「记录共享」 /
 * 「記錄共用」, so an admin clicked one name and landed on another; the page
 * now takes the menu's name, as the queue pages above do. The other eight
 * translated locales had the same split (ja-JP 共有の明細 over a page headed
 * レコード共有, and so on, #39832) and take the menu's name the same way, so
 * every locale both bundles serve is pinned, English included: a rename of the
 * English menu entry moves `sys_record_share`'s source plural label in the same
 * change.
 */
describe('record shares page: the Setup menu entry and the page heading use one name', () => {
  type NavCopy = { apps?: { setup?: { navigation?: Record<string, { label?: string }> } } };
  const menu = (locale: string): string | undefined =>
    (SetupAppTranslations[locale] as NavCopy | undefined)?.apps?.setup?.navigation?.nav_record_shares?.label;
  const share = (locale: string): ObjectCopy | undefined =>
    (SharingTranslations[locale] as { objects?: Record<string, ObjectCopy> } | undefined)?.objects?.sys_record_share;

  it.each(Object.keys(SharingTranslations))('%s: the menu entry reads as the page heading', (locale) => {
    expect(menu(locale), `${locale} menu label`).toBeTruthy();
    expect({ locale, heading: share(locale)?.pluralLabel }).toEqual({ locale, heading: menu(locale) });
  });

  // English keeps its grammatical singular (Record Share); the translated
  // menu names are not plural forms, so one record reads the menu's name too.
  it.each(Object.keys(SharingTranslations).filter((l) => l !== 'en'))(
    '%s: one record share is named as the menu entry',
    (locale) => {
      expect({ locale, label: share(locale)?.label }).toEqual({ locale, label: menu(locale) });
    },
  );
});
