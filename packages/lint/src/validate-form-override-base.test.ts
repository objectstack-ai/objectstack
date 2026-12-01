// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7-b, #37112] The reading `os validate`'s override walk takes of
 * what a base ships as `form` — both types, through the projection — and
 * D7-b's remedy, worded once. The verdict is the override write gate's, pinned
 * where the walk lives (`packages/cli/src/utils/override-declarations.ts`).
 */

import { describe, expect, it } from 'vitest';

import { formOverrideBaseRemedy, projectedFormNames, shippedFormNames } from './validate-form-override-base.js';

const SECTIONS = [{ fields: [{ field: 'subject' }] }];

describe('shippedFormNames: what a package body ships as `form`, in either type', () => {
  it('reads authored `forms:` items', () => {
    expect([...shippedFormNames({ forms: [{ name: 'crm_lead.web', object: 'crm_lead' }] })]).toEqual(['crm_lead.web']);
  });

  it.each([
    ['a container\'s `formViews` entry', { object: 'crm_lead', formViews: { create: { sections: SECTIONS } } }, 'crm_lead.create'],
    ['a container\'s default `form`, under the name it is served as', { object: 'crm_lead', form: { sections: SECTIONS } }, 'crm_lead.form'],
    ['a `viewKind: \'form\'` item', { name: 'crm_lead.create', object: 'crm_lead', viewKind: 'form', config: { sections: SECTIONS } }, 'crm_lead.create'],
  ])('reads %s through the projection', (_, view, name) => {
    expect(projectedFormNames({ views: [view] })).toEqual([name]);
    expect(shippedFormNames({ views: [view] }).has(name)).toBe(true);
  });

  it('ablation: a list at the name is no form', () => {
    const list = { name: 'crm_lead.create', object: 'crm_lead', viewKind: 'list', config: { type: 'grid', columns: ['subject'] } };
    expect(projectedFormNames({ views: [list] })).toEqual([]);
  });

  it('unions both types, and reads the map form of a collection', () => {
    expect([...shippedFormNames({
      forms: { 'crm_lead.web': { object: 'crm_lead' } },
      views: [{ object: 'crm_lead', list: { type: 'grid' }, formViews: { intake: { sections: SECTIONS } } }],
    })].sort()).toEqual(['crm_lead.intake', 'crm_lead.web']);
  });
});

describe('formOverrideBaseRemedy (D7-b)', () => {
  it('names the base and the two ways out', () => {
    const text = formOverrideBaseRemedy('crm_lead.create', 'com.example.crm');
    expect(text).toContain("'com.example.crm' ships no form named 'crm_lead.create'");
    expect(text).toContain('Remove the item');
    expect(text).toContain('fieldGroups');
    expect(text).toContain('correct the name');
  });
});
