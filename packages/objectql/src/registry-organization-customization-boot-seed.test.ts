// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] ADR-0146 D3 merge question 21: the organization customization
 * package is never disabled, so the boot seed (the durable disable record,
 * `setInitialDisabledPackageIds`) is not replayed for it — the package boots
 * enabled, and the record is reported with a warning. "The package" is the id
 * AND the namespace `org_customization`: a package under the id with another
 * namespace is seeded like any other.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { SchemaRegistry } from './registry.js';

const ID = 'com.objectstack.organization-customization';
const manifest = (namespace: string) =>
    ({ id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace }) as any;

function registry(): SchemaRegistry {
    const r = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (r as unknown as { logLevel: string }).logLevel = 'silent';
    r.setInitialDisabledPackageIds([ID]);
    return r;
}

afterEach(() => vi.restoreAllMocks());

describe('the boot seed and the organization customization package', () => {
    it('a disable record for the package is not replayed: it boots enabled, and the record is reported', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const r = registry();
        const pkg = r.installPackage(manifest('org_customization'), 'authored');
        expect(pkg.enabled).toBe(true);
        expect(pkg.status).toBe('installed');
        expect(r.isPackageDisabled(ID)).toBe(false);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('never disabled'));
    });

    it('a package under the id with another namespace is seeded disabled, as any package is', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const r = registry();
        const pkg = r.installPackage(manifest('orgcust'), 'authored');
        expect(pkg.enabled).toBe(false);
        expect(pkg.status).toBe('disabled');
    });
});
