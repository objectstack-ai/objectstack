// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { SnakeCaseIdentifierSchema } from './identifiers.zod';
import { isSnakeCaseIdentifier } from './snake-case-identifier';

const ACCEPTED = ['ab', 'a1', 'a_', 'user_profile', 'crm_account_import', 'a'.repeat(300)];
const REFUSED: readonly unknown[] = [
  '', 'a', '_a', '1a', 'Ab', 'aB', 'user-profile', 'user.profile', 'user profile', ' ab', 'ab ', 'ab\n', '客户', 'é1',
  null, undefined, 12, true, {}, ['ab'],
];

describe('isSnakeCaseIdentifier', () => {
  it.each(ACCEPTED)('accepts %j, as SnakeCaseIdentifierSchema does', (value) => {
    expect(SnakeCaseIdentifierSchema.safeParse(value).success).toBe(true);
    expect(isSnakeCaseIdentifier(value)).toBe(true);
  });

  it.each(REFUSED.map((value) => [value]))('refuses %j, as SnakeCaseIdentifierSchema does', (value) => {
    expect(SnakeCaseIdentifierSchema.safeParse(value).success).toBe(false);
    expect(isSnakeCaseIdentifier(value)).toBe(false);
  });
});
