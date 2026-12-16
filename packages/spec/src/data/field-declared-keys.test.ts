// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { FIELD_DECLARED_KEYS } from './field-declared-keys';
import { FieldSchema } from './field.zod';

describe('FIELD_DECLARED_KEYS', () => {
  it('is exactly the key list FieldSchema declares, in order (edit field-declared-keys.ts when FieldSchema gains or loses a key)', () => {
    expect([...FIELD_DECLARED_KEYS]).toEqual(Object.keys(FieldSchema.shape));
  });

  it('is frozen, so no reader can widen it at runtime', () => {
    expect(Object.isFrozen(FIELD_DECLARED_KEYS)).toBe(true);
  });
});
