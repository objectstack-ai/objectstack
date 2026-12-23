// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42711] The check's findings in the reader's language are the boot
 * notice's lines: one finding per class, held against what the messaging
 * service's REAL renderer makes of the notice for a recipient in that
 * language, over one `i18n` service. The service is authored in English and
 * defaults to zh-CN, so a label read through the wrong rung shows.
 *
 * That every pack carries exactly the English ids is pinned in
 * `upgrade-report-notification-topics.test.ts` and `access-vocabulary.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import type { AccessAdjustmentFinding } from '@objectstack/core';
import { NotificationTextRenderer } from '@objectstack/service-messaging';
import { FileI18nAdapter } from '@objectstack/service-i18n';
import { accessUpgradeNotice, type AccessUpgradeReport } from './access-upgrade-report.js';
import { accessSentencesFor, type AccessSentenceSources } from './access-upgrade-sentences.js';
import { SecurityTranslations } from './translations/index.js';

const CRM = 'com.example.crm';
const EMPTY: AccessUpgradeReport = {
  orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], adjustments: [],
  agentCeilingClamps: [], absent: [],
};
const adjustment = (over: Partial<AccessAdjustmentFinding>): AccessAdjustmentFinding => ({
  type: 'permission_extension', name: 'crm_sales_user', package: CRM, class: 'in_force_wider_than_app', requiresAcknowledgement: true, ...over,
} as AccessAdjustmentFinding);

/** One finding per class the door asks about, and one per kind of adjustment. */
const CASES: Record<string, Partial<AccessUpgradeReport>> = {
  're-enablement': { reEnablements: [{ type: 'permission', name: 'crm_rep', packageId: CRM, candidates: [{ name: 'crm_seller', positions: ['crm_lead'] }] }] },
  'orphan, switched off': { orphans: [{ type: 'position', name: 'crm_lead', packageId: CRM, switchedOff: true }] },
  'orphan, no effect': { orphans: [{ type: 'sharing_rule', name: 'crm_open', packageId: CRM, switchedOff: false }] },
  collision: { collisions: [{ rule: 'crm_open', packageId: CRM, rowId: 'r1', organizationId: 'org_1' }] },
  'broken reference': { brokenReferences: [{ type: 'permission', name: 'my_set', missing: [{ kind: 'object', name: 'crm_old' }] }] },
  'uncovered read deny': { uncoveredDenies: [{ managedSet: 'crm_rep', packageId: CRM, customerSet: 'my_set', object: 'crm_deal', fields: [{ field: 'crm_deal.amount', denies: 'read' }] }] },
  'wider object cell': { adjustments: [adjustment({ cell: 'objects.crm_deal.allowCreate', value: true, appValue: false })] },
  'narrower field cell': { adjustments: [adjustment({ class: 'in_force_narrower_than_app', requiresAcknowledgement: false, cell: 'fields.crm_deal.amount.readable', value: false, appValue: true })] },
  'position set cell': { adjustments: [adjustment({ type: 'position_extension', name: 'crm_lead', cell: 'addSets.crm_auditor', value: true, appValue: false })] },
  'default visibility': { adjustments: [adjustment({ type: 'object_extension', name: 'crm_deal', cell: 'sharingModel', value: 'public_read', appValue: 'private' })] },
  'lost tightening, renamed': { adjustments: [adjustment({ type: 'position_extension', name: 'crm_lead', class: 'orphan_tightening_lost', missing: 'crm_lead', renamedTo: 'crm_team_lead' })] },
};

const LABELS = {
  permission_extension: { crm_sales_user: 'Sales user', crm_auditor: 'Auditor' },
  position_extension: { crm_lead: 'Lead', crm_team_lead: 'Team lead' },
  object_extension: { crm_deal: 'Deal' },
  field: { 'crm_deal.amount': 'Amount' },
};
/** The incoming body no longer ships `crm_lead`: only the installed one labels it. */
const INCOMING = {
  permissions: [{ name: 'crm_sales_user', label: 'Sales user' }, { name: 'crm_auditor', label: 'Auditor' }],
  positions: [{ name: 'crm_team_lead', label: 'Team lead' }],
};
const INSTALLED = { positions: [{ name: 'crm_lead', label: 'Lead' }] };
const DEAL = { name: 'crm_deal', label: 'Deal', fields: { amount: { type: 'number', label: 'Amount' } } };
const deal = (name: string): unknown => (name === 'crm_deal' ? DEAL : undefined);

function deploymentI18n(): FileI18nAdapter {
  const i18n = new FileI18nAdapter({ defaultLocale: 'zh-CN', fallbackLocale: 'zh-CN' });
  for (const [locale, data] of Object.entries(SecurityTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
  i18n.loadTranslations('zh-CN', {
    permissions: { crm_sales_user: { label: '销售用户' }, crm_auditor: { label: '审计员' } },
    positions: { crm_lead: { label: '销售主管' }, crm_team_lead: { label: '团队主管' } },
    objects: { crm_deal: { label: '商机', fields: { amount: { label: '金额' } } } },
  });
  i18n.setSourceLocale('en');
  return i18n;
}
const sources = (i18n?: FileI18nAdapter): AccessSentenceSources => ({
  ...(i18n ? { i18n: i18n as never } : {}),
  engine: { getObject: deal, find: async () => [] },
  bodiesOf: (base) => (base === CRM ? [INCOMING, INSTALLED] : []),
});

/** What the door reads: the `describe` of the case's one finding. */
function described(locale: string, one: Partial<AccessUpgradeReport>, i18n?: FileI18nAdapter): string {
  const report = accessSentencesFor(locale, sources(i18n))!.report({ ...EMPTY, ...one });
  const family = Object.keys(one)[0] as 'orphans' | 'adjustments';
  return (report[family][0] as { describe?: string }).describe!;
}
/** What the boot notice's recipient reads for the same finding. */
function noticeLine(locale: string, one: Partial<AccessUpgradeReport>, i18n: FileI18nAdapter): string {
  const [item] = accessUpgradeNotice({ ...EMPTY, ...one, adjustmentLabels: LABELS }).keyedText.params.findings.list;
  const renderer = new NotificationTextRenderer({ getData: () => ({ getSchema: deal }) as never, getI18n: () => i18n as never });
  return renderer.render({ titleKey: item.key, params: item.params }, { title: item.fallback, body: '' }, locale).title;
}

describe('[#42711] accessSentencesFor', () => {
  it.each(Object.keys(CASES))('%s: every translated pack reads the boot notice\'s own line', (name) => {
    const i18n = deploymentI18n();
    const english = noticeLine('en', CASES[name], i18n);
    for (const locale of Object.keys(SecurityTranslations).filter((l) => l !== 'en')) {
      const line = described(locale, CASES[name], i18n);
      expect(line, locale).toBe(noticeLine(locale, CASES[name], i18n));
      expect(line, locale).not.toBe(english);
    }
  });

  it('zh-CN: the items by their labels, the cell and values in Setup\'s words', () => {
    const i18n = deploymentI18n();
    expect(described('zh-CN', CASES['wider object cell'], i18n)).toBe(
      '权限集「销售用户」，商机 × 创建：应用的值是「不允许」；你的设置「允许」仍在生效，比应用的值更宽。请在系统设置中查看：采用应用的值，或保持你的设置。',
    );
    expect(described('zh-CN', CASES['lost tightening, renamed'], i18n)).toContain('岗位「销售主管」：应用把 crm_lead 改名为 团队主管');
  });

  it('[#43800] a third-language reader reads the app\'s labels as authored unless the app declares its source language', () => {
    const owned = (name: string) => ({ name, _packageId: CRM });
    const lineIn = (declared: string | undefined) => {
      const i18n = deploymentI18n();
      i18n.setPackageSourceLocale(CRM, declared);
      const report = accessSentencesFor('ja', {
        ...sources(i18n),
        engine: { getObject: (name: string) => (name === 'crm_deal' ? { ...DEAL, _packageId: CRM } : undefined), find: async () => [], registry: { getItem: (_type: string, name: string) => owned(name) } } as never,
      })!.report({ ...EMPTY, ...CASES['wider object cell'] });
      return (report.adjustments[0] as { describe?: string }).describe!;
    };
    expect(lineIn(undefined)).toContain('Deal');
    expect(lineIn(undefined)).toContain('Sales user');
    expect(lineIn('en')).toContain('商机');
    expect(lineIn('en')).toContain('销售用户');
  });

  it('with no i18n service: this package\'s pack, over the authored labels', () => {
    expect(described('zh-CN', CASES['wider object cell'])).toContain('权限集「Sales user」，Deal × 创建：应用的值是「不允许」');
  });

  it('a finding of several kinds says each kind, in order', () => {
    const text = described('zh-CN', {
      brokenReferences: [{ type: 'permission', name: 'my_set', missing: [{ kind: 'capability', name: 'crm.export' }, { kind: 'object', name: 'crm_old' }] }],
    });
    expect(text.indexOf('不存在的对象（crm_old）')).toBeGreaterThan(0);
    expect(text.indexOf('不存在的能力（crm.export）')).toBeGreaterThan(text.indexOf('不存在的对象（crm_old）'));
  });

  it('a regional tag reaches its pack: zh-TW and zh-HK read zh-Hant, zh reads zh-CN', () => {
    const one = CASES['orphan, switched off'];
    for (const [asked, pack] of [['zh-TW', 'zh-Hant'], ['zh-HK', 'zh-Hant'], ['zh', 'zh-CN']] as const) {
      expect(described(asked, one), asked).toBe(described(pack, one));
    }
    expect(described('zh-TW', one)).not.toBe(described('zh', one));
  });

  it('nothing is translated for no locale, English, or a language with no pack', () => {
    for (const locale of [undefined, 'en', 'en-US', 'EN', 'sw', '']) {
      expect(accessSentencesFor(locale, sources(deploymentI18n())), String(locale)).toBeUndefined();
    }
  });

  it('a misbehaving i18n service costs the labels\' language, never the answer', () => {
    const broken = { getLocales: () => { throw new Error('i18n offline'); }, getTranslations: () => ({}) };
    expect(described('zh-CN', CASES['wider object cell'], broken as never)).toBe(described('zh-CN', CASES['wider object cell']));
  });
});
