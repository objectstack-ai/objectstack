// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0015 §10, #44522] Step 1c-external-scope of
 * `POST /api/v1/marketplace/install-local`: under a walled posture a package
 * whose external object states no organization scope is refused before anything
 * is registered, written or ledgered, because the next boot would refuse it.
 *
 * The finding is `@objectstack/metadata-protocol`'s own and its sentence is
 * pinned there. Pinned here: which objects of an artifact are judged, what
 * counts as a statement of the scope, which postures ask, and the door's
 * envelope. The boot half is
 * `packages/qa/dogfood/test/external-object-scope-isolated-44402.dogfood.test.ts`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The install binds the package's handlers through `@objectstack/runtime` (a
// lazy `import()` inside the plugin); its first load is paid here, at module
// top — never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { EXTERNAL_SCOPE_REMEDY } from '@objectstack/core';
import { SchemaRegistry } from '@objectstack/objectql';
import { externalScopeInstallRefusals, type ExternalScopeInstallRegistry } from './marketplace-install-local-external-scope.js';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

const RULE = 'external-object-organization-scope-undeclared';
const APP = 'com.acme.port';

const external = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    datasource: 'port_schedule',
    external: { remoteName: name },
    fields: { title: { type: 'text' } },
    ...extra,
});
const ORGANIZATION_ID = { organization_id: { type: 'text' } };

/** The service registry of a deployment whose boot reads `posture`. */
const services = (posture: string | null) => ({
    get: (name: string): unknown => {
        if (name === 'tenancy' && posture !== null) return { posture, isolationActive: posture === 'isolated' };
        throw new Error(`no ${name}`);
    },
});

const judge = (artifact: Record<string, unknown>, posture: string | null = 'isolated', registry?: ExternalScopeInstallRegistry) =>
    externalScopeInstallRefusals(artifact, services(posture), registry).map((r) => [r.object, r.path, r.packageId]);

describe('externalScopeInstallRefusals', () => {
    it('names each external object that states nothing, with the rule, the sentence and the three ways out', () => {
        const rows = externalScopeInstallRefusals(
            { id: APP, objects: [external('berth'), { name: 'note', fields: {} }] },
            services('isolated'),
            undefined,
        );
        expect(rows).toEqual([{
            rule: RULE,
            object: 'berth',
            path: 'objects[0].tenancy',
            message: expect.stringContaining("Under the 'isolated' tenancy posture"),
            hint: EXTERNAL_SCOPE_REMEDY,
        }]);
    });

    it.each<[string, Record<string, unknown>]>([
        ['its own organization_id', { fields: { title: { type: 'text' }, ...ORGANIZATION_ID } }],
        ['tenancy.enabled: false', { tenancy: { enabled: false } }],
        ['systemFields.tenant: false', { systemFields: { tenant: false } }],
    ])('accepts an object that states its scope: %s', (_label, extra) => {
        expect(judge({ id: APP, objects: [external('berth', extra)] })).toEqual([]);
    });

    it('refuses a tenant field the wall does not read, at that key', () => {
        expect(judge({ id: APP, objects: [external('berth', { tenancy: { tenantField: 'org_ref' } })] }))
            .toEqual([['berth', 'objects[0].tenancy.tenantField', undefined]]);
    });

    it('asks under `isolated` and `group` only', () => {
        const artifact = { id: APP, objects: [external('berth')] };
        expect(judge(artifact, 'group')).toHaveLength(1);
        expect(judge(artifact, 'single')).toEqual([]);
        // No tenancy service at all: the boot reads `single`.
        expect(judge(artifact, null)).toEqual([]);
    });

    it('judges every object the registration registers: a map, a nested plugin, each package body and the residual top level', () => {
        expect(judge({ manifest: { id: APP }, objects: { berth: external('ignored') } })).toEqual([['berth', 'objects.berth.tenancy', undefined]]);
        expect(judge({ id: APP, plugins: [{ name: 'p', objects: [external('crane')] }] }))
            .toEqual([['crane', 'plugins[0].objects[0].tenancy', undefined]]);
        const composed = {
            manifest: { id: APP, version: '1.0.0' },
            objects: [external('berth'), external('loose')],
            packages: [
                { manifest: { id: 'com.acme.port-core', name: 'Port core', type: 'app', version: '1.0.0', objects: [external('berth')] } },
                { manifest: { id: 'com.acme.port-map', name: 'Port map', type: 'module', version: '1.0.0', objects: [external('crane')] } },
            ],
        };
        expect(judge(composed)).toEqual([
            ['berth', 'packages[0].manifest.objects[0].tenancy', 'com.acme.port-core'],
            ['crane', 'packages[1].manifest.objects[0].tenancy', 'com.acme.port-map'],
            ['loose', 'objects[1].tenancy', APP],
        ]);
    });

    it('counts an `organization_id` an extension adds, as the boot does: delivered with the object, or from another installed package', () => {
        const extension = { extend: 'berth', fields: ORGANIZATION_ID };
        expect(judge({ id: APP, objects: [external('berth'), external('crane')], objectExtensions: [extension] }))
            .toEqual([['crane', 'objects[1].tenancy', undefined]]);
        expect(judge({ id: APP, objects: [external('berth', { fields: [{ name: 'title', type: 'text' }] })], objectExtensions: [extension] })).toEqual([]);

        const held = (packageId: string, disabled = false): ExternalScopeInstallRegistry => ({
            getObjectContributors: () => [{ packageId, ownership: 'extend', definition: { fields: ORGANIZATION_ID } }],
            isPackageDisabled: () => disabled,
        });
        const artifact = { id: APP, objects: [external('berth')] };
        expect(judge(artifact, 'isolated', held('com.acme.tenant'))).toEqual([]);
        expect(judge(artifact, 'isolated', held('com.acme.tenant', true))).toHaveLength(1);
        // The installed version's own extension is replaced by this one, which has none.
        expect(judge(artifact, 'isolated', held(APP))).toHaveLength(1);
    });

    it('leaves out what a disabled package delivers: a re-install keeps it disabled, and the boot serves none of it', () => {
        const extension = { extend: 'berth', fields: ORGANIZATION_ID };
        const off = (disabled: string): ExternalScopeInstallRegistry => ({
            getObjectContributors: () => [],
            isPackageDisabled: (packageId) => packageId === disabled,
        });
        const single = { id: APP, objects: [external('berth')], objectExtensions: [extension] };
        expect(judge(single, 'isolated', off(APP))).toEqual([['berth', 'objects[0].tenancy', undefined]]);
        expect(judge(single, 'isolated', off('com.acme.other'))).toEqual([]);

        const composed = {
            manifest: { id: APP, version: '1.0.0' },
            packages: [
                { manifest: { id: 'com.acme.port-core', name: 'Port core', type: 'app', version: '1.0.0', objects: [external('berth')] } },
                { manifest: { id: 'com.acme.port-tenant', name: 'Port tenant', type: 'module', version: '1.0.0', objectExtensions: [extension] } },
            ],
        };
        expect(judge(composed, 'isolated', off('com.acme.other'))).toEqual([]);
        expect(judge(composed, 'isolated', off('com.acme.port-tenant')))
            .toEqual([['berth', 'packages[0].manifest.objects[0].tenancy', 'com.acme.port-core']]);

        // The refusal names the package whose field would have counted, beside the ways out on the object.
        const hint = (registry: ExternalScopeInstallRegistry) => externalScopeInstallRefusals(composed, services('isolated'), registry)[0]?.hint;
        expect(hint(off('com.acme.port-tenant'))).toMatch(/^Package 'com\.acme\.port-tenant' adds the organization field .* until it is enabled\. .*organization_id/s);
    });

    it('asks the registry what the install leaves: the row, or the boot disable record of a package that has no row yet', () => {
        const registry = new SchemaRegistry({ multiTenant: false });
        registry.setInitialDisabledPackageIds([APP]);
        const artifact = { id: APP, name: 'Port', version: '1.0.0', type: 'app', objects: [external('berth')], objectExtensions: [{ extend: 'berth', fields: ORGANIZATION_ID }] };
        expect(judge(artifact, 'isolated', registry)).toHaveLength(1);
        const hint = () => externalScopeInstallRefusals(artifact, services('isolated'), registry)[0]?.hint;
        // Nothing can be enabled before the install, so the hint sends the author to the object.
        expect(hint()).toMatch(/holds a record that disables it.* cannot be enabled first: state the scope on the object itself\. .*organization_id/s);
        // The install lands the row disabled, as the door judged it; enabled, the row decides.
        registry.installPackage({ id: APP, name: 'Port', version: '1.0.0', type: 'app' } as any, 'marketplace' as any);
        expect(registry.isPackageDisabled(APP)).toBe(true);
        expect(judge(artifact, 'isolated', registry)).toHaveLength(1);
        expect(hint()).toMatch(/but it is disabled, so the field does not count until it is enabled\./);
        registry.enablePackage(APP);
        expect(judge(artifact, 'isolated', registry)).toEqual([]);
    });

    it('reads the last of several entries one package delivers for one object, as the registry holds it', () => {
        const adds = { extend: 'berth', fields: ORGANIZATION_ID };
        const later = { extend: 'berth', fields: { quay: { type: 'text' } } };
        const artifact = (...objectExtensions: unknown[]) => ({ id: APP, objects: [external('berth')], objectExtensions });
        expect(judge(artifact(adds, later))).toHaveLength(1);
        expect(judge(artifact(later, adds))).toEqual([]);
        // …and promises nothing of an enable that would not add the field.
        const off: ExternalScopeInstallRegistry = { getObjectContributors: () => [], isPackageDisabled: () => true };
        const hint = (body: unknown) => externalScopeInstallRefusals(body as any, services('isolated'), off)[0]?.hint;
        expect(hint(artifact(later, adds))).toContain('until it is enabled');
        expect(hint(artifact(adds, later))).not.toContain('until it is enabled');
        expect(hint(artifact(adds, { extend: 'berth' }))).not.toContain('until it is enabled');
    });

    it('reads the boot disable record for the artifact\'s own id only where that id is one of its packages', () => {
        const registry = new SchemaRegistry({ multiTenant: false });
        registry.setInitialDisabledPackageIds([APP]);
        const artifact = (...ids: string[]) => ({
            manifest: { id: APP, name: 'Port', version: '1.0.0', type: 'app' },
            objectExtensions: [{ extend: 'berth', fields: ORGANIZATION_ID }],
            packages: ids.map((id, i) => ({ manifest: { id, name: id, type: i === 0 ? 'app' : 'module', version: '1.0.0', ...(i === 0 ? { objects: [external('berth')] } : {}) } })),
        });
        // The registry gets no row for the artifact's id, so the record disables nothing.
        expect(judge(artifact('com.acme.port-core'), 'isolated', registry)).toEqual([]);
        // The id of a member: its row lands disabled, and its extension with it.
        expect(judge(artifact('com.acme.port-core', APP), 'isolated', registry))
            .toEqual([['berth', 'packages[0].manifest.objects[0].tenancy', 'com.acme.port-core']]);
    });
});

type Handler = (c: any) => Promise<any>;

/** A kernel under `posture`, with the installer admitted as the platform operator. */
async function install(dir: string, posture: string, body: Record<string, unknown>) {
    const routes = new Map<string, Handler>();
    const put = (method: string) => (p: string, h: Handler) => routes.set(`${method} ${p}`, h);
    const hooks = new Map<string, () => Promise<void>>();
    const registered: unknown[] = [];
    const syncSchemas = vi.fn(async () => undefined);
    const known: Record<string, unknown> = {
        'http-server': { getRawApp: () => ({ get: put('GET'), post: put('POST'), delete: put('DELETE') }) },
        manifest: { register: (m: unknown) => registered.push(m) },
        auth: installerAuthService(),
        tenancy: { posture, isolationActive: posture === 'isolated' },
        objectql: withInstallerGrants({
            syncSchemas,
            manifests: new Map(),
            registry: { getAllPackages: () => [], getPackage: () => undefined, getObjectOwner: () => undefined, getObjectContributors: () => [] },
        }),
        metadata: { get: async () => undefined },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start({
        hook: (event: string, h: () => Promise<void>) => hooks.set(event, h),
        getService: (name: string) => {
            if (known[name] === undefined) throw new Error(`no ${name}`);
            return known[name];
        },
        registerService: (name: string, svc: unknown) => { known[name] = svc; },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    } as never);
    await hooks.get('kernel:ready')?.();
    const answer = await routes.get('POST /api/v1/marketplace/install-local')!({
        req: { url: 'http://localhost:3000/x', raw: new Request('http://localhost:3000/x'), json: async () => body, param: () => undefined },
        json: (payload: unknown, status = 200) => ({ payload, status }),
    });
    return { answer, registered, syncSchemas, ledger: readdirSync(dir) };
}

describe('install-local 1c-external-scope — the door', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-ext-scope-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    const manifest = (extra?: Record<string, unknown>) => ({ id: APP, version: '1.0.0', namespace: 'port', objects: [external('port_berth', extra)] });

    it('refuses the package 422 in words that name the three ways out, and registers, syncs and ledgers nothing', async () => {
        const out = await install(dir, 'isolated', { manifest: manifest() });
        expect(out.answer.status, JSON.stringify(out.answer.payload)).toBe(422);
        expect(out.answer.payload.error.code).toBe('VALIDATION_ERROR');
        expect(out.answer.payload.error.details.refusals.map((r: any) => [r.rule, r.object])).toEqual([[RULE, 'port_berth']]);
        expect(out.answer.payload.error.message).toContain(EXTERNAL_SCOPE_REMEDY);
        expect(out.answer.payload.error.message).toContain('Nothing was installed or written.');
        expect(out.registered).toEqual([]);
        expect(out.syncSchemas).not.toHaveBeenCalled();
        expect(out.ledger).toEqual([]);
    });

    it('CONTROL: the same package installs once the object states its scope, and as it is under `single`', async () => {
        const stated = await install(dir, 'isolated', { manifest: manifest({ tenancy: { enabled: false } }) });
        expect(stated.answer.status, JSON.stringify(stated.answer.payload)).toBe(200);
        expect(stated.registered).toHaveLength(1);
        const single = await install(dir, 'single', { manifest: manifest() });
        expect(single.answer.status, JSON.stringify(single.answer.payload)).toBe(200);
    });
});
