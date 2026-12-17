// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] The body of `ensureOrganizationCustomizationPackage` over a stand-in
 * registry and install primitive: what it creates, what it answers unchanged,
 * and each refusal, all before the primitive is called. The HTTP door over the
 * real protocol and registry is `packages-ensure-organization-customization.test.ts`
 * in `@objectstack/runtime`.
 */

import { describe, it, expect } from 'vitest';
import { ensureOrganizationCustomizationPackage, type OrganizationCustomizationPackageHost } from './protocol-organization-customization-package.js';

const ID = 'com.objectstack.organization-customization';
const NS = 'org_customization';

function host(rows: Record<string, { manifest: Record<string, unknown> }> = {}) {
    const calls: any[] = [];
    const registry = {
        getPackage: (id: string) => rows[id],
        getNamespaceOwners: (namespace: string) => Object.values(rows)
            .filter((row) => row.manifest.namespace === namespace).map((row) => String(row.manifest.id)),
    };
    const h: OrganizationCustomizationPackageHost = {
        engine: { registry, manifests: new Map() } as any,
        installPackage: async (request: any) => {
            calls.push(request);
            // The primitive's persist is asynchronous: yield before the row lands.
            await new Promise((resolve) => setTimeout(resolve, 5));
            rows[request.manifest.id] = { manifest: request.manifest };
            return { package: rows[request.manifest.id] } as any;
        },
    };
    return { h, calls, rows };
}

const run = (h: OrganizationCustomizationPackageHost, request: unknown = {}) =>
    ensureOrganizationCustomizationPackage.call(h, request as any);

describe('ensureOrganizationCustomizationPackage', () => {
    it('creates the package through installPackage with the fixed manifest, admitting its id', async () => {
        const { h, calls } = host();
        expect(await run(h)).toEqual({ packageId: ID, namespace: NS, created: true, writable: true });
        expect(calls).toEqual([{
            manifest: { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: NS },
            admitOrganizationCustomization: true,
        }]);
    });

    it('answers an installed package unchanged: created false, nothing installed', async () => {
        const { h, calls } = host({ [ID]: { manifest: { id: ID, namespace: NS } } });
        expect(await run(h)).toEqual({ packageId: ID, namespace: NS, created: false, writable: true });
        expect(calls).toHaveLength(0);
    });

    it('concurrent calls on one registry install once', async () => {
        const { h, calls } = host();
        const answers = await Promise.all([run(h), run(h), run(h)]);
        expect(answers.map((a) => a.created)).toEqual([true, false, false]);
        expect(calls).toHaveLength(1);
    });

    it('refuses a request carrying any key: 400, nothing installed', async () => {
        const { h, calls } = host();
        await expect(run(h, { namespace: 'mine' })).rejects.toMatchObject({ statusCode: 400 });
        expect(calls).toHaveLength(0);
    });

    it('refuses with no registry: 503', async () => {
        const h: OrganizationCustomizationPackageHost = { engine: {} as any, installPackage: async () => ({}) as any };
        await expect(run(h)).rejects.toMatchObject({ statusCode: 503 });
    });

    it('never adopts a package under the id that declares another namespace: 409', async () => {
        const { h, calls } = host({ [ID]: { manifest: { id: ID, namespace: 'orgcust' } } });
        await expect(run(h)).rejects.toMatchObject({ statusCode: 409, code: 'RESOURCE_CONFLICT', message: expect.stringContaining("declares namespace 'orgcust'") });
        expect(calls).toHaveLength(0);
    });

    it('refuses the namespace owned by another package: 422 NAMESPACE_CONFLICT', async () => {
        const { h, calls } = host({ 'com.acme.org': { manifest: { id: 'com.acme.org', namespace: NS } } });
        await expect(run(h)).rejects.toMatchObject({ statusCode: 422, code: 'NAMESPACE_CONFLICT' });
        expect(calls).toHaveLength(0);
    });
});
