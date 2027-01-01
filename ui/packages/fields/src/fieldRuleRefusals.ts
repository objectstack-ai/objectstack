/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** One rule a value breaks: the server's `fields[]` entry shape. */
export interface FieldRuleRefusal {
  field: string;
  code: string;
  message: string;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A rule as `buildValidationRules` emits it: an authored message, or a key the caller localizes. */
interface EmittedRule {
  value?: unknown;
  message?: string;
  messageKey?: string;
}

const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

/** The number an inline number editor staged, or `undefined` when it is not one. */
function numericValue(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function ruleMessage(
  rule: EmittedRule,
  t: Translate,
  label: string,
  interp: Record<string, unknown> = {},
): string {
  if (typeof rule.message === 'string' && rule.message) return rule.message;
  return t(rule.messageKey ?? 'validation.pattern', { field: label, ...interp });
}

/**
 * The rules one value breaks, one entry per broken rule. `rules` is what
 * `buildValidationRules` answers for the field; `label` names the field in the
 * messages. A blank value breaks `required` alone. `rules.validate` is not
 * read: it is a function the caller runs, and may answer with a promise.
 */
export function fieldRuleRefusals(
  field: string,
  value: unknown,
  rules: Record<string, unknown>,
  label: string,
  t: Translate,
): FieldRuleRefusal[] {
  const refusals: FieldRuleRefusal[] = [];
  if (isBlank(value)) {
    if (rules.required) {
      refusals.push({
        field,
        code: 'required',
        message: typeof rules.required === 'string' ? rules.required : t('validation.required', { field: label }),
      });
    }
    return refusals;
  }
  const min = rules.min as EmittedRule | undefined;
  const max = rules.max as EmittedRule | undefined;
  const n = numericValue(value);
  if (n !== undefined && min && typeof min.value === 'number' && n < min.value) {
    refusals.push({ field, code: 'min_value', message: ruleMessage(min, t, label, { min: min.value }) });
  }
  if (n !== undefined && max && typeof max.value === 'number' && n > max.value) {
    refusals.push({ field, code: 'max_value', message: ruleMessage(max, t, label, { max: max.value }) });
  }
  if (typeof value === 'string') {
    const minLength = rules.minLength as EmittedRule | undefined;
    const maxLength = rules.maxLength as EmittedRule | undefined;
    const pattern = rules.pattern as (EmittedRule & { value?: RegExp }) | undefined;
    if (minLength && typeof minLength.value === 'number' && value.length < minLength.value) {
      refusals.push({ field, code: 'min_length', message: ruleMessage(minLength, t, label, { min: minLength.value }) });
    }
    if (maxLength && typeof maxLength.value === 'number' && value.length > maxLength.value) {
      refusals.push({ field, code: 'max_length', message: ruleMessage(maxLength, t, label, { max: maxLength.value }) });
    }
    if (pattern && pattern.value instanceof RegExp && !pattern.value.test(value)) {
      refusals.push({ field, code: 'pattern', message: ruleMessage(pattern, t, label) });
    }
  }
  return refusals;
}
