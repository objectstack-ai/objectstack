// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48137] `POST /api/v1/marketplace/install-local` refuses a package with
 * upgrade scripts while no runner exists: `422 VALIDATION_ERROR` naming them,
 * before anything is registered or written, in every shape the key arrives in.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The install binds the package's handlers through `@objectstack/runtime` (a
// lazy `import()` inside the plugin); its first load is paid here, at module
// top — never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { UPGRADE_SCRIPTS_PLATFORM_RELEASE } from '@objectstack/spec/system';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Handler = (c: any) => Promise<any>;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-upgrade-scripts-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

async function install(manifest: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    const routes = new Map<string, Handler>();
    const add = (method: string) => (path: string, handler: Handler) => routes.set(`${method} ${path}`, handler);
    const rawApp = { get: add('GET'), post: add('POST'), delete: add('DELETE') };
    const registered: unknown[] = [];
    const hooks = new Map<string, () => Promise<void>>();
    const services: Record<string, any> = {
        'http-server': { getRawApp: () => rawApp },
        manifest: { register: (m: unknown) => registered.push(m) },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas: async () => undefined,
            manifests: new Map(),
            registry: { getAllPackages: () => [], getPackage: () => undefined },
        }),
        metadata: { get: async () => undefined },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start({
        hook: (event: string, handler: () => Promise<void>) => hooks.set(event, handler),
        getService: (name: string) => {
            if (services[name] === undefined) throw new Error(`no ${name}`);
            return services[name];
        },
        registerService: (name: string, service: unknown) => { services[name] = service; },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    } as any);
    await hooks.get('kernel:ready')?.();
    const res = await routes.get('POST /api/v1/marketplace/install-local')!({
        req: {
            url: 'http://localhost:3000/x', raw: new Request('http://localhost:3000/x'),
            json: async () => ({ manifest, ...extra }), param: () => undefined,
        },
        json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
    });
    return { res, registered, ledger: readdirSync(dir) };
}

const meta = { id: 'com.example.bills', name: 'Bills', namespace: 'bnd', version: '1.1.0', type: 'app' };
const upgradeScripts = [{ name: 'fill_total', version: '1.1.0' }];

describe('install-local of a package with upgrade scripts', () => {
    it.each([
        ['a flat body', { ...meta, upgradeScripts }, {}],
        ['an artifact with its manifest beside', { manifest: meta, upgradeScripts }, {}],
        ['a package of an artifact', { ...meta, packages: [{ manifest: { ...meta, upgradeScripts } }] }, {}],
        ['an unmanaged copy', { ...meta, installModes: ['managed', 'unmanaged'], upgradeScripts }, { installMode: 'unmanaged' }],
        ['a dry run', { ...meta, upgradeScripts }, { dryRun: true }],
    ])('refuses %s and writes nothing', async (_label, manifest, extra) => {
        const { res, registered, ledger } = await install(manifest, extra);
        expect(res.status).toBe(422);
        expect(res.payload).toMatchObject({
            success: false,
            error: { code: 'VALIDATION_ERROR', details: { upgradeScripts: ['fill_total'] } },
        });
        expect(res.payload.error.message).toContain('does not run them yet');
        expect(registered).toEqual([]);
        expect(ledger).toEqual([]);
    });

    // `os build` writes this release into every artifact with a script, as the first that runs one. A release with
    // that number, or a prerelease of it, must not go out while the door above still refuses them.
    it('refuses only on a platform below the release that is said to run them', () => {
        const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
        const [is, runs] = [version.replace(/-.*$/, ''), UPGRADE_SCRIPTS_PLATFORM_RELEASE].map((v) => v.split('.').map(Number));
        expect(
            is![0]! - runs![0]! || is![1]! - runs![1]! || is![2]! - runs![2]!,
            `this is platform ${version} and has no runner: move UPGRADE_SCRIPTS_PLATFORM_RELEASE to the release that gets it`,
        ).toBeLessThan(0);
    });

    it('installs a package whose list is empty', async () => {
        const { res, registered } = await install({ ...meta, upgradeScripts: [] });
        expect(res.status).toBe(200);
        expect(registered).toHaveLength(1);
    });
});
