// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The near-miss warning's user-facing sentence in the request's language
 * (#43572; ruling record 6819749037, the pattern `finding-user-text.test.ts`
 * pins): `validate-component-types.user-text.ts`, rendered from the rule's REAL
 * finding in every platform locale and carried out of the save door on a `page`
 * write.
 */

import { describe, it, expect } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import { COMPONENT_TYPES_USER_TEXT } from './validate-component-types.user-text.js';
import { COMPONENT_TYPE_UNKNOWN, validateComponentTypes } from './validate-component-types.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

const MANIFEST = { components: { 'object-metric': {}, 'object-grid': {} } };
const salesPage = (component: Record<string, unknown>) => ({
  name: 'sales_home',
  label: '销售看板',
  type: 'app',
  regions: [{ name: 'main', components: [component] }],
});
const findingOf = (component: Record<string, unknown>) => {
  const found = validateComponentTypes({ pages: [salesPage(component)] }, MANIFEST);
  expect(found).toHaveLength(1);
  return found[0]!;
};

describe('near-miss block type user text', () => {
  it('has a sentence in every platform locale, merged into the finding catalog', () => {
    expect(Object.keys(COMPONENT_TYPES_USER_TEXT)).toEqual([COMPONENT_TYPE_UNKNOWN]);
    expect(Object.keys(COMPONENT_TYPES_USER_TEXT[COMPONENT_TYPE_UNKNOWN]!).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    expect(FINDING_USER_TEXT_CATALOG[COMPONENT_TYPE_UNKNOWN]).toBe(COMPONENT_TYPES_USER_TEXT[COMPONENT_TYPE_UNKNOWN]);
  });

  it.each([
    ['a named block', { type: 'object-metirc', properties: { title: '未结商机' } }, '未结商机'],
    ['a block with no name', { type: 'object-metirc' }, undefined],
  ])('names the page, the type and the known one in every locale: %s', (_what, component, blockName) => {
    const finding = findingOf(component);
    const english = findingUserMessage(finding, ['en'])!;
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const text = findingUserMessage(finding, [tag])!;
      for (const name of ['销售看板', 'object-metirc', 'object-metric', ...(blockName ? [blockName] : [])]) {
        expect(text, tag).toContain(name);
      }
      expect(text, tag).not.toMatch(/undefined|\$\{|`|""|“”|「」/);
      expect(text, tag).not.toContain('sales_home');
      if (tag !== 'en') expect(text, tag).not.toBe(english);
    }
  });

  it('a refusal under the same id carries no user sentence', () => {
    const [refusal] = validateComponentTypes({ pages: [salesPage({ type: 'global:serch' })] }, MANIFEST);
    expect(refusal!.severity).toBe('error');
    expect(findingUserMessage(refusal!, ['zh-CN'])).toBeUndefined();
  });

  it('leaves the save door on the wire field', () => {
    const { errors, advisories } = runRuntimeAuthoringRules({
      type: 'page',
      item: salesPage({ type: 'object-metirc' }),
      sduiManifest: MANIFEST,
    });
    expect(errors).toEqual([]);
    const advisory = advisories.find((f) => f.rule === COMPONENT_TYPE_UNKNOWN)!;
    const issue = RuntimeAuthoringIssueSchema.parse({
      rule: advisory.rule,
      path: advisory.path,
      where: advisory.where,
      message: advisory.message,
      hint: advisory.hint,
      severity: advisory.severity,
      userMessage: findingUserMessage(advisory, ['zh-CN', 'en']),
    });
    expect(issue.severity).toBe('warning');
    expect(issue.userMessage).toContain('object-metric');
  });
});
