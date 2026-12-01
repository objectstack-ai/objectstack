// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import {
  FORM_OVERRIDE_BASE_RULE_GRADE,
  FORM_OVERRIDE_BASE_SHIPS_NO_FORM,
  shippedFormNames,
  validateFormOverrideBases,
} from './validate-form-override-base.js';

const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const SECTIONS = [{ fields: [{ field: 'subject' }] }];
const overrides = { package: BASE, basedOn: '1.0.0' };

const artifact = (base: Record<string, unknown>, pair: Record<string, unknown>) => ({
  packages: [
    { manifest: { id: BASE, ...base } },
    { manifest: { id: PAIR, dependencies: [BASE], ...pair } },
  ],
});

const override = (name: string) => ({ forms: [{ name, object: 'crm_lead', overrides, sections: SECTIONS }] });

describe('form-override-base-ships-no-form (ADR-0159 D7-b)', () => {
  it('refuses an override of a form the base ships in neither type, at the gate\'s grade, naming the two ways out', () => {
    const [finding, ...rest] = validateFormOverrideBases(artifact({ forms: [] }, override('crm_lead.create')));
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      severity: 'error',
      rule: FORM_OVERRIDE_BASE_SHIPS_NO_FORM,
      grade: FORM_OVERRIDE_BASE_RULE_GRADE,
      path: 'packages[1].manifest.forms[0]',
      packageId: PAIR,
      base: BASE,
      name: 'crm_lead.create',
    });
    expect(finding!.hint).toContain('Remove the item');
    expect(finding!.hint).toContain('fieldGroups');
    expect(finding!.hint).toContain('correct the name');
  });

  it('admits an override of a base that ships the form as a `form` item', () => {
    expect(validateFormOverrideBases(artifact({ forms: [{ name: 'crm_lead.create', object: 'crm_lead' }] }, override('crm_lead.create')))).toEqual([]);
  });

  it.each([
    ['a container\'s `formViews` entry', { views: [{ object: 'crm_lead', formViews: { create: { type: 'simple', sections: SECTIONS } } }] }],
    ['a container\'s default `form`', { views: [{ object: 'crm_lead', form: { type: 'simple', sections: SECTIONS } }] }],
    ['a `viewKind: \'form\'` item', { views: [{ name: 'crm_lead.create', object: 'crm_lead', viewKind: 'form', config: { sections: SECTIONS } }] }],
  ])('admits an override of a base that still authors the old shape: %s', (_, base) => {
    const name = (base as any).views[0].form ? 'crm_lead.form' : 'crm_lead.create';
    expect(validateFormOverrideBases(artifact(base, override(name)))).toEqual([]);
  });

  it('ablation: a list at the name is no form, so the override is refused', () => {
    const base = { views: [{ name: 'crm_lead.create', object: 'crm_lead', viewKind: 'list', config: { type: 'grid', columns: ['subject'] } }] };
    expect(validateFormOverrideBases(artifact(base, override('crm_lead.create')))).toHaveLength(1);
  });

  it('judges no base the artifact does not carry: that is the publish door\'s question', () => {
    const stack = { packages: [{ manifest: { id: PAIR, dependencies: [BASE], ...override('crm_lead.create') } }] };
    expect(validateFormOverrideBases(stack)).toEqual([]);
  });

  it('judges a single-package stack by its manifest id', () => {
    const stack = { manifest: { id: PAIR }, ...override('crm_lead.create') };
    expect(validateFormOverrideBases(stack)).toEqual([]);
  });

  it('reads both types when listing what a body ships', () => {
    expect([...shippedFormNames({
      forms: [{ name: 'crm_lead.web' }],
      views: [{ object: 'crm_lead', list: { type: 'grid' }, formViews: { intake: { sections: SECTIONS } } }],
    })].sort()).toEqual(['crm_lead.intake', 'crm_lead.web']);
  });
});
