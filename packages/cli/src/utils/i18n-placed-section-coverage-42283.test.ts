// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42283] `os i18n extract` and `os i18n check` on a field group one package
// places on another package's object (`objectExtensions[].place[].group`):
// the group renders as a section of the target's record page, headed by
// `objects.<target>._sections.<key>.label`. Extract now scaffolds that key and
// check reports it missing, through the shared walker in `@objectstack/lint`.

import { describe, it, expect } from 'vitest';
import { extractTranslations } from './i18n-bundle-extract.js';
import { computeI18nCoverage } from './i18n-coverage.js';

const ACCOUNT = {
  name: 'account',
  label: 'Account',
  fields: { name: { label: 'Name', group: 'basics' } },
  fieldGroups: [{ key: 'basics', label: 'Basic Information' }],
};

const TAX_EXTENSION = {
  extend: 'account',
  fields: { tax_region: { label: 'Tax Region', type: 'text' } },
  place: [{ group: { key: 'tax', label: 'Tax', fields: ['tax_region'] }, after: 'basics' }],
};

const packaged = (translations: unknown[] = []) => ({
  objects: [ACCOUNT],
  packages: [
    { manifest: { id: 'com.acme.crm', objects: [ACCOUNT] } },
    { manifest: { id: 'com.acme.tax', objectExtensions: [TAX_EXTENSION] } },
  ],
  i18n: { defaultLocale: 'en', supportedLocales: ['ja-JP'] },
  translations,
});

describe('os i18n on a field group an extension places (#42283)', () => {
  it('extract scaffolds the placed group\'s heading beside the owner\'s', () => {
    const result = extractTranslations(
      { objects: [ACCOUNT], objectExtensions: [TAX_EXTENSION] },
      { locales: ['ja-JP'], fill: 'default' },
    );
    expect((result.bundles['ja-JP'] as any).objects.account._sections).toEqual({
      basics: { label: 'Basic Information' },
      tax: { label: 'Tax' },
    });
  });

  it('check reports the placed group\'s heading missing when the bundle lacks it', () => {
    const report = computeI18nCoverage(packaged([
      { 'ja-JP': { objects: { account: { _sections: { basics: { label: '基本情報' } } } } } },
    ]));
    const sections = report.issues.filter((issue) => issue.source === 'section');
    expect(sections.map((issue) => [issue.locale, issue.key])).toEqual([
      ['ja-JP', 'objects.account._sections.tax.label'],
    ]);
  });

  it('check is quiet once the bundle carries it', () => {
    const report = computeI18nCoverage(packaged([
      { 'ja-JP': { objects: { account: { _sections: { basics: { label: '基本情報' }, tax: { label: '税務' } } } } } },
    ]));
    expect(report.issues.filter((issue) => issue.source === 'section')).toEqual([]);
  });
});
