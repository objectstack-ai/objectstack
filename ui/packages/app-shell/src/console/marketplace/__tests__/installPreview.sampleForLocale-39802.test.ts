// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39802 — the install confirm said only "depends on the language
 * used at install" for a package whose samples are scoped by locale, even
 * after the runtime had said which language they load in. The preview now
 * keeps each counted dataset, and `sampleRecordsForLocale` counts the ones
 * the seed loader loads for that language; the confirm names a suggested
 * permission set by its label.
 */

import { describe, expect, it } from 'vitest';
import { installPreviewOf, sampleRecordsForLocale } from '../installPreview';

const records = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `r${i}` }));

const PER_MARKET = installPreviewOf({
  id: 'app.acme.crm',
  permissions: [{ name: 'crm_user', label: 'CRM User', isDefault: true }, { name: 'crm_guest', isDefault: true }],
  data: [
    { object: 'crm_stage', records: records(3) },
    { object: 'crm_account', locale: ['en-US'], records: records(5) },
    { object: 'crm_account', locale: ['zh-CN'], records: records(4) },
    { object: 'crm_account', locale: ['ja-JP'], fallback: true, records: records(2) },
    { object: 'crm_lead', locale: ['zh-CN'], env: ['dev'], records: records(6) },
  ],
})!;

describe('sampleRecordsForLocale (objectstack#39802)', () => {
  it('counts the locale-neutral datasets plus the ones that list the language', () => {
    expect(sampleRecordsForLocale(PER_MARKET.sampleDatasets, 'en-US')).toEqual({ count: 3 + 5, atMost: false });
  });

  it('compares the tag case-insensitively, and an environment-scoped dataset makes it an upper bound', () => {
    expect(sampleRecordsForLocale(PER_MARKET.sampleDatasets, 'zh-cn')).toEqual({ count: 3 + 4 + 6, atMost: true });
  });

  it('a fallback dataset loads for its object when no dataset of that object lists the language', () => {
    expect(sampleRecordsForLocale(PER_MARKET.sampleDatasets, 'de-DE')).toEqual({ count: 3 + 2, atMost: false });
  });

  it('`zh` does not match `zh-CN`, as in the loader', () => {
    expect(sampleRecordsForLocale(PER_MARKET.sampleDatasets, 'zh')).toEqual({ count: 3 + 2, atMost: false });
  });

  it('no locale is the unrestricted load: every dataset', () => {
    expect(sampleRecordsForLocale(PER_MARKET.sampleDatasets, null)).toEqual({ count: 3 + 5 + 4 + 2 + 6, atMost: true });
  });
});

describe('suggested sets by label (objectstack#39802)', () => {
  it('keeps the declared label of each suggested set, and none for a set without one', () => {
    expect(PER_MARKET.suggestedGrants).toEqual(['crm_user', 'crm_guest']);
    expect(PER_MARKET.suggestedGrantLabels).toEqual({ crm_user: 'CRM User' });
  });
});
