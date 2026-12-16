// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { MetadataProtectionFields } from './metadata-protection.zod';
import { OverrideDeclarationFields } from './override-declaration.zod';
import { METADATA_PROTECTION_FIELD_KEYS, OVERRIDE_DECLARATION_FIELD_KEYS } from './protection-field-keys';

describe('zod-free key lists of the spliced kernel shapes (#40029)', () => {
  it('METADATA_PROTECTION_FIELD_KEYS is Object.keys(MetadataProtectionFields), in order', () => {
    expect([...METADATA_PROTECTION_FIELD_KEYS]).toStrictEqual(Object.keys(MetadataProtectionFields));
  });

  it('OVERRIDE_DECLARATION_FIELD_KEYS is Object.keys(OverrideDeclarationFields), in order', () => {
    expect([...OVERRIDE_DECLARATION_FIELD_KEYS]).toStrictEqual(Object.keys(OverrideDeclarationFields));
  });

  it('both lists are frozen', () => {
    expect(Object.isFrozen(METADATA_PROTECTION_FIELD_KEYS)).toBe(true);
    expect(Object.isFrozen(OVERRIDE_DECLARATION_FIELD_KEYS)).toBe(true);
  });
});
