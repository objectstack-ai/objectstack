// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// objectstack#39146 — a translation bundle's navigation node may carry only
// `keywords` (the entry keeps its source label at runtime). The label it does
// not carry is still owed: `os i18n check` and `os lint`'s `i18n/missing-*`
// family both read `computeI18nCoverage`, which expects
// `apps.<app>.navigation.<id>.label` from the lint walker and finds nothing
// there. A keywords-only node must not make a missing translation look done.

import { describe, it, expect } from 'vitest';
import { defineStack } from '@objectstack/spec';

import { computeI18nCoverage } from '../src/utils/i18n-coverage.js';

const I18N = { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'], fallbackLocale: 'en' };

const app = {
  name: 'kw_desk',
  label: 'Desk',
  navigation: [
    { id: 'nav_accounts', type: 'url', url: '/accounts', label: 'Accounts' },
    { id: 'nav_cases', type: 'url', url: '/cases', label: 'Cases' },
  ],
};

function stack(casesNode: Record<string, unknown>) {
  return defineStack({
    manifest: { id: 'com.example.kwnav', name: 'Keywords Nav', namespace: 'kw', version: '1.0.0', type: 'app', engines: { protocol: '^19' } },
    apps: [app],
    i18n: I18N,
    translations: [{
      'zh-CN': { apps: { kw_desk: { label: '服务台', navigation: { nav_accounts: { label: '客户' }, nav_cases: casesNode } } } },
    }],
  } as any);
}

const zhNavIssueKeys = (config: any) =>
  computeI18nCoverage(config, { strict: true }).issues
    .filter((i) => i.locale === 'zh-CN' && i.source === 'navigation')
    .map((i) => i.key);

describe('a keywords-only navigation node still owes its label to the coverage gate (#39146)', () => {
  it('reports the label of a node that carries only keywords as untranslated', () => {
    expect(zhNavIssueKeys(stack({ keywords: ['工单', '案例'] }))).toEqual(['apps.kw_desk.navigation.nav_cases.label']);
  });

  it('control: reports nothing once the node carries its label beside the keywords', () => {
    expect(zhNavIssueKeys(stack({ label: '工单', keywords: ['案例'] }))).toEqual([]);
  });
});
