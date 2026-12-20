// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { validateTranslationReferences } from './validate-translation-references.js';
import { TRANSLATION_PACKAGE_KEY_UNKNOWN } from './validate-translation-package-keys.js';
import { TRANSLATION_PACKAGE_KEY_UNKNOWN_EXPLANATION } from './rule-explanations/translations.js';

// [#37993] A bundle's `packages.<manifest id>` key, judged against the package
// ids the stack declares. Each case runs the whole translation rule, the entry
// `os validate` and the save door call.

const CRM = 'com.acme.crm';
const HR = 'com.acme.hr';

const stackWith = (packages: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  manifest: { id: CRM, name: 'CRM' },
  translations: [{ 'zh-CN': { packages } }],
  ...extra,
});

const packageFindings = (stack: Record<string, unknown>, options = {}) =>
  validateTranslationReferences(stack, options).filter((f) => f.rule === TRANSLATION_PACKAGE_KEY_UNKNOWN);

describe('translation-package-key-unknown (#37993)', () => {
  it('a key that names no declared package warns, naming the key, the locale and the closest id', () => {
    const findings = validateTranslationReferences(stackWith({ 'com.acme.crn': { name: '客户关系' } }));
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.rule).toBe(TRANSLATION_PACKAGE_KEY_UNKNOWN);
    expect(f.severity).toBe('warning');
    expect(f.path).toBe('translations[0]["zh-CN"].packages["com.acme.crn"]');
    expect(f.where).toBe('locale "zh-CN" · package "com.acme.crn"');
    expect(f.message).toContain('"com.acme.crn"');
    expect(f.message).toContain(`Did you mean "${CRM}"?`);
  });

  it('a key far from every declared id warns without a guess', () => {
    const [f] = packageFindings(stackWith({ 'org.other.warehouse': { name: '仓库' } }));
    expect(f).toBeDefined();
    expect(f.message).not.toContain('Did you mean');
  });

  it("the stack's own manifest id is silent", () => {
    expect(validateTranslationReferences(stackWith({ [CRM]: { name: '客户关系', description: '销售' } }))).toEqual([]);
  });

  it("a sibling package's id in a composed artifact (`packages[].manifest.id`) is silent", () => {
    const stack = stackWith({ [HR]: { name: '人事' } }, { packages: [{ manifest: { id: HR, name: 'HR' } }] });
    expect(packageFindings(stack)).toEqual([]);
    // Control: the same key on the same stack without the sibling warns.
    expect(packageFindings(stackWith({ [HR]: { name: '人事' } }))).toHaveLength(1);
  });

  it('a platform package id (`com.objectstack.`), which Setup lists and translates by the same key, is silent', () => {
    expect(packageFindings(stackWith({
      'com.objectstack.audit': { name: '审计' },
      'com.objectstack.service.approvals': { name: '审批' },
    }))).toEqual([]);
  });

  it('a package-less stack is silent: no manifest id to resolve against', () => {
    expect(validateTranslationReferences({ translations: [{ 'zh-CN': { packages: { 'com.acme.crn': { name: 'x' } } } }] }))
      .toEqual([]);
    expect(validateTranslationReferences({ manifest: { id: CRM }, translations: [{ 'zh-CN': {} }] })).toEqual([]);
  });

  it('is not judged at the save door, whose snapshot carries no manifest', () => {
    const stack = {
      manifest: { id: CRM },
      translations: [{ locale: 'zh-CN', packages: { 'com.acme.crn': { name: 'x' } } }],
    };
    expect(packageFindings(stack, { runtimeWriteType: 'translation' })).toEqual([]);
  });

  it('reports each locale on its own path', () => {
    const stack = { manifest: { id: CRM }, translations: [{ 'zh-CN': { packages: { 'com.acme.crn': {} } }, 'ja-JP': { packages: { 'com.acme.crn': {} } } }] };
    expect(packageFindings(stack).map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].packages["com.acme.crn"]',
      'translations[0]["ja-JP"].packages["com.acme.crn"]',
    ]);
  });

  it('the verdict is one line of at most 200 characters, and `os explain` text is keyed by the rule id', () => {
    const [f] = packageFindings(stackWith({ 'com.acme.crn': {} }));
    for (const text of [f.message, f.hint]) {
      expect(text).not.toContain('\n');
      expect(text.length).toBeLessThanOrEqual(200);
    }
    expect(TRANSLATION_PACKAGE_KEY_UNKNOWN_EXPLANATION.rule).toBe(TRANSLATION_PACKAGE_KEY_UNKNOWN);
  });
});
