// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44083 — the sections of the default record page, in the running
 * app and in the page Studio saves from it, are the same with one company and
 * with two. The record header names the company.
 */
import { afterEach, expect, it } from 'vitest';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import { applyOwningCompanyOffer, setSeveralCompanies } from '@object-ui/core';
import { deriveRecordDetailSections, deriveStudioDetailSections } from '../recordDetailSections';

const LABELS = { moreDetails: 'More details', ungrouped: 'Other' };
const served = (extra: Record<string, unknown>): any => applyOwningCompanyOffer({
  name: 'deal',
  fields: {
    ...structuredClone(injectedSystemColumnDefs({ name: 'deal', fields: {} })),
    title: { type: 'text' },
    notes: { type: 'textarea' },
    amount: { type: 'number', group: 'main' },
  },
  ...extra,
});

afterEach(() => setSeveralCompanies(undefined));

it.each([
  ['no field groups', {}],
  ['field groups', { fieldGroups: [{ key: 'main', label: 'Main' }] }],
])('[objectstack#44083] a second company adds no line to the record body: %s', (_name, extra) => {
  for (const derive of [deriveRecordDetailSections, deriveStudioDetailSections]) {
    setSeveralCompanies(false);
    const one = derive(served(extra), LABELS);
    expect(JSON.stringify(one)).toContain('"title"');
    setSeveralCompanies(true);
    const def = served(extra);
    expect(def.fields.owning_company_id.hidden).toBe(false);
    expect(derive(def, LABELS)).toEqual(one);
  }
});
