/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack-ai/objectstack#47471 — `fieldRuleRefusals` applies what
 * `buildValidationRules` answers for a field to one value, for the hosts that
 * hold their own values.
 */
import { describe, expect, it } from 'vitest';
import { buildValidationRules, fieldRuleRefusals } from '../index';

const t = (key: string, options?: Record<string, unknown>) => `${key} ${JSON.stringify(options)}`;
const refuse = (def: Record<string, unknown>, value: unknown) =>
  fieldRuleRefusals('f', value, buildValidationRules(def) ?? {}, 'F', t).map((r) => [r.code, r.message]);

describe('fieldRuleRefusals', () => {
  it('says each broken rule with its own code and numbers', () => {
    expect(refuse({ type: 'number', min: 2, max: 4 }, 1)).toEqual([['min_value', 'validation.min {"field":"F","min":2}']]);
    expect(refuse({ type: 'number', min: 2, max: 4 }, 5)).toEqual([['max_value', 'validation.max {"field":"F","max":4}']]);
    expect(refuse({ type: 'email', minLength: 5 }, 'a@b')).toEqual([
      ['min_length', 'validation.minLength {"field":"F","min":5}'],
      ['pattern', 'validation.email {"field":"F"}'],
    ]);
  });

  it('an authored message wins', () => {
    expect(refuse({ type: 'text', maxLength: 2, max_length_message: 'Too long' }, 'abc')).toEqual([['max_length', 'Too long']]);
  });

  it('a blank value breaks `required` alone', () => {
    expect(refuse({ type: 'email', required: true, minLength: 5 }, '  ')).toEqual([['required', 'validation.required {"field":"F"}']]);
    expect(refuse({ type: 'email', minLength: 5 }, '')).toEqual([]);
  });
});
