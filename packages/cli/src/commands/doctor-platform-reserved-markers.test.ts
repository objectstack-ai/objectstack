// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] The at-rest half of the platform-marker reservation: an installed
 * package (a ledger entry) that declares a platform-reserved namespace, scope
 * `system` or an id under `com.objectstack.` keeps loading, and `os doctor`
 * reports it — one warning row per package, its markers named, the remedy
 * given. A package with none produces no row.
 */

import { describe, it, expect } from 'vitest';
// doctor.ts reaches this through a lazy `import()`; its first load is paid at
// collection, never inside a clocked `it`.
import '@objectstack/spec/migrations';
import { installedPackageReservedMarkerChecks } from './doctor.js';

describe('[#40601] os doctor — installed packages carrying a platform-reserved marker', () => {
  it('one warning row per package that carries one, naming every marker', () => {
    const rows = installedPackageReservedMarkerChecks([
      { manifestId: 'com.acme.crm', manifest: { id: 'com.acme.crm', namespace: 'crm', scope: 'project' } },
      { manifestId: 'com.acme.sysish', manifest: { manifest: { id: 'com.acme.sysish', namespace: 'sys' }, objects: [] } },
      { manifestId: 'com.objectstack.fake', manifest: { id: 'com.objectstack.fake', namespace: 'fake', scope: 'system' } },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === 'warning' && r.name === 'Installed packages')).toBe(true);
    expect(rows[0]!.message).toContain("'com.acme.sysish'");
    expect(rows[0]!.message).toContain("namespace 'sys'");
    expect(rows[1]!.message).toContain("scope 'system'");
    expect(rows[1]!.message).toContain("id 'com.objectstack.fake'");
    expect(rows[1]!.fix).toContain('Rebuild it');
  });

  it('CONTROL: no entry, or entries with their own markers, give no row', () => {
    expect(installedPackageReservedMarkerChecks([])).toEqual([]);
    expect(installedPackageReservedMarkerChecks([
      { manifestId: 'com.acme.crm', manifest: { id: 'com.acme.crm', namespace: 'crm' } },
      { packageId: 'com.acme.x', manifest: null },
    ])).toEqual([]);
  });
});
