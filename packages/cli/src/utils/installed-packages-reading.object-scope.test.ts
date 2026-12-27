// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `refuseObjectOutOfReach`: the `--object` of the `os migrate` commands that
 * walk one object, judged against the boot's composition. The commands' own
 * runs over a real install ledger are
 * `commands/migrate/object-scoped.installed-apps.integration.test.ts`; pinned
 * here is the case that test cannot stage without a second database: an
 * installed app's object kept in a datasource this boot has no driver for.
 */

import { describe, expect, it } from 'vitest';
import { refuseObjectOutOfReach } from './installed-packages-reading.js';
// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD: the
// source under test reaches them through dynamic `import()`s (`scripts/check-test-source-alias.mjs`).
import '@objectstack/cloud-connection';
import '@objectstack/runtime';
import '@objectstack/service-datasource';

const COMPOSED = { installedPackages: { reading: { ledger: '/ledger', read: [{ id: 'com.example.crm', version: '1.0.0' }], notRead: [] } } };

/** A kernel whose engine holds `crm_lead` of the installed `com.example.crm`, bound to `crm_ds`, driven by `driver`. */
const kernelWith = (driver: unknown) => ({
  getService: (name: string) => (name !== 'objectql' ? undefined : {
    registry: {
      getObjectOwner: (object: string) => (object === 'crm_lead' ? { packageId: 'com.example.crm' } : undefined),
      getPackage: (id: string) => (id === 'com.example.crm' ? { source: 'marketplace', manifest: {} } : undefined),
    },
    resolveEffectiveDatasource: () => 'crm_ds',
    getDriverForObject: () => driver,
  }),
});

const thrown = (fn: () => void): (Error & { code?: string }) | null => {
  try { fn(); return null; } catch (error) { return error as Error & { code?: string }; }
};

describe('refuseObjectOutOfReach', () => {
  it('refuses an installed app\'s object kept in a datasource this boot cannot connect, naming both', () => {
    const error = thrown(() => refuseObjectOutOfReach(kernelWith(undefined), COMPOSED as never, null, 'crm_lead', ['crm_lead']));
    expect(error?.message).toContain("crm_lead of the installed app com.example.crm is kept in the datasource 'crm_ds'");
    expect(error?.message).toContain('so nothing was read');
  });

  it('takes the same object once its datasource has a driver', () => {
    expect(thrown(() => refuseObjectOutOfReach(kernelWith({}), COMPOSED as never, null, 'crm_lead', ['crm_lead']))).toBeNull();
  });

  it('refuses an undeclared name as OBJECT_NOT_FOUND, with no word on installed apps when every one was read', () => {
    const error = thrown(() => refuseObjectOutOfReach(kernelWith({}), COMPOSED as never, null, 'crm_lad', ['crm_lead']));
    expect(error?.code).toBe('OBJECT_NOT_FOUND');
    expect(error?.message).not.toContain('installed package');
  });
});
