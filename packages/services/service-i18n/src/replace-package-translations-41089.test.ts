// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41089] `FileI18nAdapter` replaces a package's translations.
 *
 * `loadTranslations` deep-merges each bundle into the locale's map, so a key a
 * package's new version dropped (a field's `help`, an option label, a view
 * name) stayed served after a reinstall or an upgrade until the runtime
 * restarted, and an uninstall left every key behind. The install door now
 * hands a package's bundles to `replacePackageTranslations(packageId,
 * byLocale)`, which takes that package's earlier rows out and leaves every
 * other contributor's rows as they were. The same seam on the core in-memory
 * fallback is pinned in `packages/core`.
 */

import { describe, it, expect } from 'vitest';
import { FileI18nAdapter } from './file-i18n-adapter.js';

const PKG = 'com.example.crm';
const HELP = 'objects.crm_account.fields.name.help';
const LABEL = 'objects.crm_account.fields.name.label';

const V1 = { 'zh-CN': { objects: { crm_account: { fields: { name: { label: '客户名称', help: '公司或组织的法定名称' } } } } } };
const V2 = { 'zh-CN': { objects: { crm_account: { fields: { name: { label: '客户全称' } } } } } };
const PLATFORM = { objects: { sys_user: { label: '用户' } } };

describe('[#41089] FileI18nAdapter.replacePackageTranslations', () => {
  it('a reinstall without a key stops serving it, in t() and in getTranslations()', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    i18n.replacePackageTranslations(PKG, V1);
    expect(i18n.t(HELP, 'zh-CN')).toBe('公司或组织的法定名称');

    i18n.replacePackageTranslations(PKG, V2);

    expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
    expect(i18n.t(LABEL, 'zh-CN')).toBe('客户全称');
    expect((i18n.getTranslations('zh-CN') as any).objects.crm_account.fields.name).toEqual({ label: '客户全称' });
  });

  it('the control: two loadTranslations calls still deep-merge, so the dropped key stays (why the seam exists)', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    i18n.loadTranslations('zh-CN', V1['zh-CN']);
    i18n.loadTranslations('zh-CN', V2['zh-CN']);
    expect(i18n.t(HELP, 'zh-CN')).toBe('公司或组织的法定名称');
  });

  it('an empty byLocale withdraws the package and the locale only it held; platform rows stay', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    i18n.replacePackageTranslations(PKG, { ...V1, 'ja-JP': { objects: { crm_account: { label: '顧客' } } } });
    i18n.loadTranslations('zh-CN', PLATFORM);

    i18n.replacePackageTranslations(PKG, {});

    expect(i18n.t(LABEL, 'zh-CN')).toBe(LABEL);
    expect(i18n.t('objects.sys_user.label', 'zh-CN')).toBe('用户');
    // ja-JP was only the package's; zh-CN is held under its table tag.
    expect(i18n.getLocales()).toEqual(['zh-Hans']);
  });

  it('other packages and bare loads keep their rows, and the arrival order still decides a shared key', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    i18n.loadTranslations('zh-CN', { shared: { word: '平台' }, ...PLATFORM });
    i18n.replacePackageTranslations(PKG, { 'zh-CN': { shared: { word: '包一' }, only: { pkg: '一' } } });
    i18n.replacePackageTranslations('com.example.other', { 'zh-CN': { other: { label: '其他' } } });
    i18n.loadTranslations('zh-CN', { shared: { word: '后到的平台' } });
    expect(i18n.t('shared.word', 'zh-CN')).toBe('后到的平台');

    i18n.replacePackageTranslations(PKG, { 'zh-CN': { shared: { word: '包二' } } });

    expect(i18n.t('shared.word', 'zh-CN')).toBe('包二');
    expect(i18n.t('only.pkg', 'zh-CN')).toBe('only.pkg');
    expect(i18n.t('other.label', 'zh-CN')).toBe('其他');
    expect(i18n.t('objects.sys_user.label', 'zh-CN')).toBe('用户');
  });

  it('a zh-Hans reinstall replaces the zh-CN rows (one language, one bundle)', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    i18n.replacePackageTranslations(PKG, V1);
    i18n.replacePackageTranslations(PKG, { 'zh-Hans': V2['zh-CN'] });

    expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
    expect(i18n.t(LABEL, 'zh-Hans')).toBe('客户全称');
  });

  it('the authored layer still wins, and the merged view is rebuilt after the replace', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    i18n.replacePackageTranslations(PKG, V1);
    i18n.replaceAuthoredTranslations({ 'zh-CN': { objects: { crm_account: { label: '租户改的' } } } });
    expect((i18n.getTranslations('zh-CN') as any).objects.crm_account.fields.name.help).toBe('公司或组织的法定名称');

    i18n.replacePackageTranslations(PKG, V2);

    expect((i18n.getTranslations('zh-CN') as any).objects.crm_account.fields.name.help).toBeUndefined();
    expect(i18n.t('objects.crm_account.label', 'zh-CN')).toBe('租户改的');
  });
});
