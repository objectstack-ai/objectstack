// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40923] `registerManifest` refuses the reserved `internal:` prefix in any
 * letter case. The records `recordOnce` writes live under that prefix in
 * `sys_platform_setting`, and a store whose text comparison ignores case
 * (MySQL's default collation) addresses the row `internal:auth` from a
 * manifest namespace spelled `INTERNAL:auth` too. So a manifest under any
 * casing of the prefix would give those records a settings door.
 *
 * Hardening: every caller of `registerManifest` is host code handing over a
 * shipped manifest, and the published manifest schema admits no colon.
 */

import { describe, expect, it } from 'vitest';
import { SettingsService } from './settings-service.js';
import { UnknownNamespaceError } from './settings-service.types.js';

describe('#40923 registerManifest refuses the reserved prefix in any letter case', () => {
  it.each(['internal:auth', 'Internal:auth', 'INTERNAL:auth', 'iNtErNaL:Auth'])(
    'refuses %s, and the namespace stays unknown to the settings door',
    async (namespace) => {
      const svc = new SettingsService({ env: {} });
      expect(() => svc.registerManifest({ namespace, label: 'x', specifiers: [] } as never))
        .toThrow(/reserved 'internal:' prefix/);
      await expect(svc.getNamespace(namespace, {})).rejects.toBeInstanceOf(UnknownNamespaceError);
    },
  );

  it('still takes a namespace that only contains the word', () => {
    const svc = new SettingsService({ env: {} });
    expect(() => svc.registerManifest({ namespace: 'internal_tools', label: 'x', specifiers: [] } as never))
      .not.toThrow();
  });
});
