/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The shared mapping the import wizard saves (objectstack#37359): the draft is
 * the spec's `mapping` item, built from the wizard's column map, write mode and
 * match fields, and refused when it could not say which column it means.
 */
import { describe, it, expect } from 'vitest';
import { MappingSchema } from '@objectstack/spec/data';
import { buildSharedMappingDraft, isSharedMappingName, suggestSharedMappingName } from './sharedMappingDraft';

const BASE = {
  objectName: 'crm_lead',
  headers: ['Company', 'Email', 'Notes'],
  name: 'lead_feed',
  label: ' Lead feed ',
};

describe('buildSharedMappingDraft (objectstack#37359)', () => {
  it('an insert: one header → field rename per mapped column, in column order, no upsertKey', () => {
    const r = buildSharedMappingDraft({ ...BASE, mapping: { 1: 'email', 0: 'company' }, writeMode: 'insert', matchFields: ['email'] });
    expect(r).toEqual({
      ok: true,
      draft: {
        name: 'lead_feed',
        label: 'Lead feed',
        targetObject: 'crm_lead',
        sourceFormat: 'csv',
        fieldMapping: [{ source: 'Company', target: 'company' }, { source: 'Email', target: 'email' }],
        mode: 'insert',
      },
    });
  });

  it('an upsert carries its match fields as upsertKey, and the draft is a valid mapping item', () => {
    const r = buildSharedMappingDraft({ ...BASE, mapping: { 0: 'company', 1: 'email' }, writeMode: 'upsert', matchFields: ['email'] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft.mode).toBe('upsert');
    expect(r.draft.upsertKey).toEqual(['email']);
    expect(MappingSchema.safeParse(r.draft).success).toBe(true);
  });

  it('saves each header trimmed, as the import door trims it before the lookup', () => {
    const r = buildSharedMappingDraft({ ...BASE, headers: [' Company', ' Email ', 'Notes'], mapping: { 0: 'company', 1: 'email' }, writeMode: 'insert', matchFields: [] });
    expect(r.ok && r.draft.fieldMapping).toEqual([
      { source: 'Company', target: 'company' },
      { source: 'Email', target: 'email' },
    ]);
  });

  it('a match field whose column is no longer mapped is not saved as a key', () => {
    const r = buildSharedMappingDraft({ ...BASE, mapping: { 0: 'company' }, writeMode: 'update', matchFields: ['email'] });
    expect(r).toEqual({ ok: false, refusal: { kind: 'no-match-fields' } });
  });

  it('nothing mapped is refused', () => {
    expect(buildSharedMappingDraft({ ...BASE, mapping: {}, writeMode: 'insert', matchFields: [] }))
      .toEqual({ ok: false, refusal: { kind: 'nothing-mapped' } });
  });

  it('a mapped column whose header another column shares, or that has none, is refused, each header named once', () => {
    const r = buildSharedMappingDraft({
      ...BASE,
      headers: ['Company', 'Company ', '', 'Email'],
      mapping: { 0: 'company', 2: 'notes', 3: 'email' },
      writeMode: 'insert',
      matchFields: [],
    });
    expect(r).toEqual({ ok: false, refusal: { kind: 'ambiguous-headers', headers: ['Company', ''] } });
  });

  it('a duplicated header on an UNMAPPED column refuses nothing', () => {
    const r = buildSharedMappingDraft({ ...BASE, headers: ['Company', 'Notes', 'Notes'], mapping: { 0: 'company' }, writeMode: 'insert', matchFields: [] });
    expect(r.ok).toBe(true);
  });
});

describe('the shared mapping name (objectstack#37359)', () => {
  it('follows the spec identifier grammar', () => {
    expect(isSharedMappingName('lead_feed')).toBe(true);
    expect(isSharedMappingName('Lead feed')).toBe(false);
    expect(isSharedMappingName('1_feed')).toBe(false);
    expect(isSharedMappingName('a')).toBe(false);
  });

  it('is suggested from the label, or from the object when the label has no Latin letters', () => {
    expect(suggestSharedMappingName('Supplier price list (2026)', 'crm_lead')).toBe('supplier_price_list_2026');
    expect(suggestSharedMappingName('Café réservations', 'crm_lead')).toBe('cafe_reservations');
    expect(suggestSharedMappingName('供应商价格表', 'crm_lead')).toBe('crm_lead_import');
    expect(suggestSharedMappingName('2026 list', 'crm_lead')).toBe('list');
  });
});
