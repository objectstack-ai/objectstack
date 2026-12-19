// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] The body of `ensureOrganizationCustomizationPackage` over a stand-in
 * registry and install primitive: what it creates, what it answers unchanged,
 * and each refusal, all before the primitive is called. The HTTP door over the
 * real protocol and registry is `packages-ensure-organization-customization.test.ts`
 * in `@objectstack/runtime`.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/lint';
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

/**
 * [#40333, L2 N5] The install primitive itself holds an admitting caller to the
 * package's manifest: the install-over and canonical-manifest refusals are
 * asked here as at the HTTP door, before the registry is reached.
 */
describe('installPackage: an admitted install of the package (N5)', () => {
    const CANONICAL = { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: NS };

    function makeImpl(rows: Record<string, { manifest: Record<string, unknown> }> = {}) {
        const registryCalls: any[] = [];
        const engine = {
            registry: {
                getPackage: (id: string) => rows[id],
                installPackage: (manifest: any) => {
                    registryCalls.push(manifest);
                    rows[manifest.id] = { manifest };
                    return { manifest, status: 'installed', enabled: true };
                },
            },
            find: async () => [],
        };
        const services = new Map<string, any>([['package', { publish: vi.fn(async () => ({ success: true })) }]]);
        return { impl: new ObjectStackProtocolImplementation(engine as never, () => services), registryCalls };
    }

    const refusalOf = (run: () => Promise<unknown>) => run().then(() => 'installed', (e: unknown) => e as any);

    it('installs the ensured manifest when the package is absent', async () => {
        const { impl, registryCalls } = makeImpl();
        expect(await refusalOf(() => impl.installPackage({ manifest: CANONICAL, admitOrganizationCustomization: true } as any))).toBe('installed');
        expect(registryCalls.map((m) => m.id)).toEqual([ID]);
    });

    it('refuses an install over the installed package: 409 edit-manifest, the registry never reached', async () => {
        const { impl, registryCalls } = makeImpl({ [ID]: { manifest: { ...CANONICAL } } });
        const thrown = await refusalOf(() => impl.installPackage({ manifest: CANONICAL, admitOrganizationCustomization: true } as any));
        expect({ statusCode: thrown?.statusCode, code: thrown?.code, act: thrown?.act })
            .toEqual({ statusCode: 409, code: 'RESOURCE_CONFLICT', act: 'edit-manifest' });
        expect(registryCalls).toEqual([]);
    });

    it('refuses any manifest but the ensured one: 400 INVALID_REQUEST naming what differs', async () => {
        for (const manifest of [
            { ...CANONICAL, name: 'Mine' },
            { ...CANONICAL, version: '2.0.0' },
            { ...CANONICAL, description: 'extra' },
        ]) {
            const { impl, registryCalls } = makeImpl();
            const thrown = await refusalOf(() => impl.installPackage({ manifest, admitOrganizationCustomization: true } as any));
            expect({ statusCode: thrown?.statusCode, code: thrown?.code }, JSON.stringify(manifest))
                .toEqual({ statusCode: 400, code: 'INVALID_REQUEST' });
            expect(thrown.message).toMatch(/its manifest is fixed by the platform.*Nothing was installed\.$/);
            expect(registryCalls).toEqual([]);
        }
    });

    it('the ensure door over the real primitive still creates once, then answers unchanged', async () => {
        const { impl, registryCalls } = makeImpl();
        expect(await impl.ensureOrganizationCustomizationPackage()).toMatchObject({ packageId: ID, created: true });
        expect(await impl.ensureOrganizationCustomizationPackage()).toMatchObject({ packageId: ID, created: false });
        expect(registryCalls).toHaveLength(1);
    });
});
