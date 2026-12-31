/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47471 — a phone field's format rule is the server's own pattern,
 * so every surface that reads `buildValidationRules` refuses what the server does.
 */
import { describe, it, expect } from 'vitest';
import { PHONE_FIELD_VALUE_RE } from '@objectstack/spec/data';
import { createI18n } from '@object-ui/i18n';
import { buildValidationRules } from '../index';
import { fieldRuleRefusals } from '../fieldRuleRefusals';

describe('buildValidationRules — a phone field', () => {
  const rules = buildValidationRules({ type: 'phone', name: 'tel' });

  it("carries the spec's pattern and the phone sentence", () => {
    expect(rules.pattern.value).toBe(PHONE_FIELD_VALUE_RE);
    expect(rules.pattern.messageKey).toBe('validation.phone');
  });

  it.each(['en', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es', 'pt-BR', 'ru', 'ar'])('says it in %s', (lng) => {
    const t = createI18n({ defaultLanguage: lng, detectBrowserLanguage: false }).t as never;
    const said = fieldRuleRefusals('tel', 'abc', rules, 'Tel', t).map((r) => r.message);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/5.*\+ \( \) - \.|\+ \( \) - \..*5/);
    expect(fieldRuleRefusals('tel', '+1 (555) 010-0000', rules, 'Tel', t)).toEqual([]);
  });

  it('is not given to a text field that only displays as a phone number', () => {
    expect(buildValidationRules({ type: 'text', name: 'tel', format: 'phone' })).toBeUndefined();
  });
});
