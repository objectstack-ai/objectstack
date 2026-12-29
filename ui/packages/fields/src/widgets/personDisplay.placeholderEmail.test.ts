/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A person row's subtitle never carries a placeholder address (ruling
 * 7828495574: placeholder emails are never shown, for any account).
 *
 * A phone-only person or an AI service account stores
 * `u-TOKEN@placeholder.invalid`; the subtitle drops it like an empty value and
 * keeps the other fields. CONTROL: a real address is still shown.
 */

import { describe, it, expect } from 'vitest';
import { getPersonSubtitle } from './personDisplay';

const PLACEHOLDER = 'u-abcdefghij2345672345@placeholder.invalid';
const FIELDS = ['email', 'primary_business_unit_id.name'];

describe('getPersonSubtitle: a placeholder address is never shown', () => {
  it('drops a placeholder address and keeps the other fields', () => {
    const row = { email: PLACEHOLDER, primary_business_unit_id: { name: 'Sales' } };
    expect(getPersonSubtitle(row, FIELDS)).toBe('Sales');
    expect(getPersonSubtitle({ email: PLACEHOLDER.toUpperCase() }, ['email'])).toBe('');
  });

  it('CONTROL: a real address is kept', () => {
    const row = { email: 'ravi@example.com', primary_business_unit_id: { name: 'Sales' } };
    expect(getPersonSubtitle(row, FIELDS)).toBe('ravi@example.com · Sales');
  });
});
