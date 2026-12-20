// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0168 R12 — the discovery reading behind the adjustment's scope select:
 * only the served descriptor `capabilities.hierarchyScopes: { enabled: true }`
 * says the hierarchy depths are enforced; everything else reads `false`
 * (fail-closed, ruling 7868917464 scope 6). The page-level pins are in
 * `PermissionSetAdjust.test.tsx`.
 */

import { describe, expect, it } from 'vitest';
import { hierarchyScopesEnforcedOf } from './useHierarchyScopesEnforced.js';

describe('[R12] hierarchyScopesEnforcedOf reads the served descriptor, fail-closed', () => {
  it('true exactly when the descriptor is enabled', () => {
    expect(hierarchyScopesEnforcedOf({ capabilities: { hierarchyScopes: { enabled: true } } })).toBe(true);
    expect(
      hierarchyScopesEnforcedOf({ capabilities: { hierarchyScopes: { enabled: true, description: 'x' }, ai: { enabled: false } } }),
    ).toBe(true);
  });

  it('false when the server says not enforced', () => {
    expect(hierarchyScopesEnforcedOf({ capabilities: { hierarchyScopes: { enabled: false } } })).toBe(false);
  });

  it('false when the key, the capability map or the document is missing', () => {
    expect(hierarchyScopesEnforcedOf({ capabilities: { ai: { enabled: true } } })).toBe(false);
    expect(hierarchyScopesEnforcedOf({ version: '18.0.0' })).toBe(false);
    expect(hierarchyScopesEnforcedOf(null)).toBe(false);
    expect(hierarchyScopesEnforcedOf(undefined)).toBe(false);
  });

  it('false for an off-spec shape: no dialect is read as enforcement', () => {
    for (const entry of [true, 'true', 1, { enabled: 'true' }, { enabled: 1 }, [true]]) {
      expect(hierarchyScopesEnforcedOf({ capabilities: { hierarchyScopes: entry } }), JSON.stringify(entry)).toBe(false);
    }
    expect(hierarchyScopesEnforcedOf({ capabilities: ['hierarchyScopes'] })).toBe(false);
  });
});
