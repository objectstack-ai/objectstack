/**
 * objectstack#39472 — `useObjectLabel().picklistLabel` / `picklistOptionLabel`,
 * a shared picklist's name and option labels in the reader's language.
 *
 * The served translation document carries `picklists.NAME.label` and
 * `picklists.NAME.options.VALUE`, and `transformSpecTranslations` copies the
 * group onto the `app` namespace. An option value may contain dots, so a
 * dot-separated `t()` key path would split it into segments: these cases pin
 * that the value is read as ONE key, that a bundle carrying only `picklists`
 * is discovered, and that a miss answers the caller's fallback.
 */
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { I18nProvider, useObjectTranslation } from '../provider';
import { useObjectLabel } from '../useObjectLabel';
import { transformSpecTranslations } from '../utils/spec-translations';

function wrapperFor(language: 'en' | 'zh-CN') {
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(I18nProvider, {
      config: { defaultLanguage: language, detectBrowserLanguage: false },
      persistLanguage: false,
      children,
    });
}

function hookIn(language: 'en' | 'zh-CN', served?: Record<string, unknown>) {
  const { result } = renderHook(
    () => ({ labels: useObjectLabel(), i18n: useObjectTranslation().i18n }),
    { wrapper: wrapperFor(language) },
  );
  if (served) {
    result.current.i18n.addResourceBundle(language, 'translation', transformSpecTranslations(served), true, true);
  }
  return result;
}

describe('useObjectLabel().picklistLabel / picklistOptionLabel (objectstack#39472)', () => {
  it('zh-CN: a bundle that translates only picklists names the list and its options', () => {
    const result = hookIn('zh-CN', {
      picklists: { lead_source: { label: '线索来源', options: { web: '网站', referral: '转介绍' } } },
    });
    expect(result.current.labels.picklistLabel('lead_source', 'Lead Source')).toBe('线索来源');
    expect(result.current.labels.picklistOptionLabel('lead_source', 'web', 'Web')).toBe('网站');
    expect(result.current.labels.picklistOptionLabel('lead_source', 'referral', 'Referral')).toBe('转介绍');
  });

  it('an option value containing dots is read as one key', () => {
    const result = hookIn('zh-CN', {
      picklists: { lead_source: { options: { 'partner.reseller': '经销伙伴' } } },
    });
    expect(result.current.labels.picklistOptionLabel('lead_source', 'partner.reseller', 'Reseller')).toBe('经销伙伴');
  });

  it('does not match an option nested by the segments of a dotted value', () => {
    // The shape a `t('picklists.lead_source.options.partner.reseller')` lookup would have read.
    const result = hookIn('zh-CN', {
      picklists: { lead_source: { options: { partner: { reseller: '错的' } } } },
    });
    expect(result.current.labels.picklistOptionLabel('lead_source', 'partner.reseller', 'Reseller')).toBe('Reseller');
  });

  it('a miss answers the fallback, the empty string included', () => {
    const result = hookIn('zh-CN', {
      picklists: { lead_source: { options: { web: '网站' } } },
    });
    // No `label` in the entry, another list, another option.
    expect(result.current.labels.picklistLabel('lead_source', '')).toBe('');
    expect(result.current.labels.picklistLabel('industry', 'Industry')).toBe('Industry');
    expect(result.current.labels.picklistOptionLabel('lead_source', 'email', '')).toBe('');
    expect(result.current.labels.picklistOptionLabel('industry', 'web', 'Web')).toBe('Web');
  });

  it('en with no bundle: the fallback', () => {
    const result = hookIn('en');
    expect(result.current.labels.picklistLabel('lead_source', 'Lead Source')).toBe('Lead Source');
    expect(result.current.labels.picklistOptionLabel('lead_source', 'web', 'Web')).toBe('Web');
  });
});

describe('useObjectLabel().picklistDescription — `picklists.NAME.description`', () => {
  it('zh-CN: reads the list\'s translated description', () => {
    const result = hookIn('zh-CN', {
      picklists: { lead_source: { label: '线索来源', description: '线索最初从哪里来', options: {} } },
    });
    expect(result.current.labels.picklistDescription('lead_source', 'Where a lead first came from'))
      .toBe('线索最初从哪里来');
    // The label and the description are separate leaves.
    expect(result.current.labels.picklistLabel('lead_source', '')).toBe('线索来源');
  });

  it('a miss answers the fallback, the empty string included', () => {
    const result = hookIn('zh-CN', {
      picklists: { lead_source: { label: '线索来源', options: { web: '网站' } } },
    });
    expect(result.current.labels.picklistDescription('lead_source', '')).toBe('');
    expect(result.current.labels.picklistDescription('lead_source', 'Where a lead first came from'))
      .toBe('Where a lead first came from');
    expect(result.current.labels.picklistDescription('industry', 'Industries')).toBe('Industries');
  });

  it('never answers an option label as the description', () => {
    const result = hookIn('zh-CN', {
      picklists: { lead_source: { options: { description: '描述选项' } } },
    });
    expect(result.current.labels.picklistDescription('lead_source', '')).toBe('');
    expect(result.current.labels.picklistOptionLabel('lead_source', 'description', '')).toBe('描述选项');
  });

  it('en with no bundle: the fallback', () => {
    const result = hookIn('en');
    expect(result.current.labels.picklistDescription('lead_source', 'Where a lead first came from'))
      .toBe('Where a lead first came from');
  });
});
