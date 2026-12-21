// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3] An object extension's `basedOn`: the app's version when the
 * default visibility (`sharingModel`) was last written or kept, as on a
 * position or permission-set adjustment. Advice for the upgrade notice only;
 * the Setup default-visibility door stamps it.
 */

import { describe, expect, it } from 'vitest';
import { ObjectExtensionSchema } from './object.zod';

describe('[ADR-0168 D3] ObjectExtensionSchema.basedOn', () => {
  it('is an authorable key: a row carrying it beside `sharingModel` parses whole, the key kept', () => {
    const parsed = ObjectExtensionSchema.safeParse({ extend: 'crm_opportunity', sharingModel: 'private', basedOn: '4.0.0' });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.basedOn).toBe('4.0.0');
  });

  it('is optional: a row without it parses as before', () => {
    expect(ObjectExtensionSchema.safeParse({ extend: 'crm_opportunity', sharingModel: 'private' }).success).toBe(true);
  });

  it('is a non-empty string: an empty or non-string version is refused at the key', () => {
    for (const basedOn of ['', 4]) {
      const parsed = ObjectExtensionSchema.safeParse({ extend: 'crm_opportunity', sharingModel: 'private', basedOn });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual(['basedOn']);
    }
  });
});
