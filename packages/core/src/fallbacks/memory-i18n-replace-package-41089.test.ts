// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41089] The in-memory i18n fallback replaces a package's translations.
 *
 * `loadTranslations` deep-merges, so a key a package's new version dropped (a
 * field's `help`, an option label, a view name) stayed served after a
 * reinstall or an upgrade until the runtime restarted, and an uninstall left
 * every key behind. `replacePackageTranslations(packageId, byLocale)` takes
 * the package's earlier rows out and puts the new ones in, and leaves every
 * other contributor's rows as they were. The same seam on `FileI18nAdapter`
 * is pinned in service-i18n's suite; the install door that calls it in
 * cloud-connection's.
 */

import { describe, it, expect } from 'vitest';
import type { II18nService } from '@objectstack/spec/contracts';
import { createMemoryI18n } from './memory-i18n.js';

const PKG = 'com.example.crm';
const HELP = 'objects.crm_account.fields.name.help';
const LABEL = 'objects.crm_account.fields.name.label';

const V1 = { 'zh-CN': { objects: { crm_account: { fields: { name: { label: '客户名称', help: '公司或组织的法定名称' } } } } } };
const V2 = { 'zh-CN': { objects: { crm_account: { fields: { name: { label: '客户全称' } } } } } };
/** A platform plugin's bundle, loaded with a bare `loadTranslations`. */
const PLATFORM = { objects: { sys_user: { label: '用户' } } };

describe('[#41089] createMemoryI18n().replacePackageTranslations', () => {
  it('a reinstall without a key stops serving it, and serves the renamed label', () => {
    const i18n = createMemoryI18n();
    i18n.replacePackageTranslations(PKG, V1);
    expect(i18n.t(HELP, 'zh-CN')).toBe('公司或组织的法定名称');

    i18n.replacePackageTranslations(PKG, V2);

    expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
    expect(i18n.t(LABEL, 'zh-CN')).toBe('客户全称');
  });

  it('the control: two loadTranslations calls still deep-merge, so the dropped key stays (why the seam exists)', () => {
    const i18n = createMemoryI18n();
    i18n.loadTranslations('zh-CN', V1['zh-CN']);
    i18n.loadTranslations('zh-CN', V2['zh-CN']);
    expect(i18n.t(HELP, 'zh-CN')).toBe('公司或组织的法定名称');
  });

  it('an empty byLocale withdraws the package (uninstall, or a version with no translations), and the locale it alone held', () => {
    const i18n = createMemoryI18n();
    i18n.replacePackageTranslations(PKG, { ...V1, 'ja-JP': { objects: { crm_account: { label: '顧客' } } } });
    i18n.loadTranslations('zh-CN', PLATFORM);

    i18n.replacePackageTranslations(PKG, {});

    expect(i18n.t(LABEL, 'zh-CN')).toBe(LABEL);
    expect(i18n.t('objects.sys_user.label', 'zh-CN')).toBe('用户');
    // ja-JP was only the package's; zh-CN is held under its table tag.
    expect(i18n.getLocales()).toEqual(['zh-Hans']);
  });

  it('other packages and bare loads keep their rows, and the arrival order still decides a shared key', () => {
    const i18n = createMemoryI18n();
    i18n.loadTranslations('zh-CN', { shared: { word: '平台' }, ...PLATFORM });
    i18n.replacePackageTranslations(PKG, { 'zh-CN': { shared: { word: '包一' }, only: { pkg: '一' } } });
    i18n.replacePackageTranslations('com.example.other', { 'zh-CN': { other: { label: '其他' } } });
    i18n.loadTranslations('zh-CN', { shared: { word: '后到的平台' } });

    // Nothing removed yet: exactly the deep-merge of every load, in order.
    expect(i18n.t('shared.word', 'zh-CN')).toBe('后到的平台');

    i18n.replacePackageTranslations(PKG, { 'zh-CN': { shared: { word: '包二' } } });

    // The package's new rows go in at the end of the order, where a fresh load would.
    expect(i18n.t('shared.word', 'zh-CN')).toBe('包二');
    expect(i18n.t('only.pkg', 'zh-CN')).toBe('only.pkg');
    expect(i18n.t('other.label', 'zh-CN')).toBe('其他');
    expect(i18n.t('objects.sys_user.label', 'zh-CN')).toBe('用户');
  });

  it('two spellings of one language are one bundle: a zh-Hans reinstall replaces the zh-CN rows', () => {
    const i18n = createMemoryI18n();
    i18n.replacePackageTranslations(PKG, V1);
    i18n.replacePackageTranslations(PKG, { 'zh-Hans': V2['zh-CN'] });

    expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
    expect(i18n.t(LABEL, 'zh-Hans')).toBe('客户全称');
  });

  it('the authored layer still wins over the package rows, and survives the replace', () => {
    const i18n = createMemoryI18n();
    i18n.replacePackageTranslations(PKG, V1);
    i18n.replaceAuthoredTranslations({ 'zh-CN': { objects: { crm_account: { fields: { name: { label: '租户改的名' } } } } } });

    i18n.replacePackageTranslations(PKG, V2);

    expect(i18n.t(LABEL, 'zh-CN')).toBe('租户改的名');
    expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
  });
});

// [#41419] Both members are the DECLARED `II18nService` capability now: the
// fallback is assignable to the contract with them typed, not probed.
describe('[#41419] the in-memory fallback implements the declared whole-set replace', () => {
  it('is an II18nService that carries replacePackageTranslations and replaceAuthoredTranslations', () => {
    const service: II18nService = createMemoryI18n();

    expect(typeof service.replacePackageTranslations).toBe('function');
    expect(typeof service.replaceAuthoredTranslations).toBe('function');
  });
});
