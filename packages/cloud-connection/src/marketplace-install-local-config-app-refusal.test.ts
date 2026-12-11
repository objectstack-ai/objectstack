// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sample-data doors' 404 for an app the server started from its own
 * configuration (ruling record 7623405135, letter B: no reload entry, only a
 * clear refusal).
 *
 * Reseed, purge and count share one lookup: an install-ledger entry, else an
 * unmanaged copy this door made. An app a `defineStack()` host boots (`os dev`,
 * `os serve`) has neither, and the registry row it does have says
 * `source: 'code'`. For that id the three doors keep `404 RESOURCE_NOT_FOUND`
 * and say why the door does not apply and what to do; for an id the server
 * did not load from its configuration — nothing at all, a `marketplace` row
 * whose ledger entry is gone, an `authored` base that is no copy — they keep
 * "No marketplace install for …". Nothing is read from or written to the
 * database on either answer.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';

import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';
import { isLoadedFromServerConfiguration } from './marketplace-install-local-config-app-refusal.js';
// The doors reach the runtime through a dynamic import; paid here, during
// collection, so no clocked window measures that load.
import '@objectstack/runtime';

type Handler = (c: any) => Promise<any>;

const IL = '/api/v1/marketplace/install-local';
const DOORS = [
    ['reseed', `POST ${IL}/:manifestId/reseed-sample-data`, 'Reloading sample data'],
    ['purge', `POST ${IL}/:manifestId/purge-sample-data`, 'Clearing sample data'],
    ['count', `GET ${IL}/:manifestId/sample-data`, 'Counting sample data'],
] as const;

const CONFIG_APP = 'app.test.config_booted';
const MARKETPLACE_ROW = 'app.test.ledger_lost';
const AUTHORED_BASE = 'app.test.studio_base';
const NOTHING = 'app.test.not_here';

function makeC(manifestId: string) {
    return {
        req: {
            url: `http://localhost:3000${IL}`,
            raw: new Request('http://localhost:3000/x'),
            json: async () => ({}),
            param: (k: string) => (k === 'manifestId' ? manifestId : undefined),
            query: () => ({}),
            header: () => undefined,
        },
        json: vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 })),
    };
}

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-config-app-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

/**
 * Boot the plugin with an EMPTY install ledger over a registry holding one
 * row of each origin. The config app is in the engine's manifest map too, as
 * `registerApp` leaves it, so it is no writable base and never a copy.
 */
async function boot() {
    const rows: Record<string, { manifest: { id: string; version: string }; source: string }> = {
        [CONFIG_APP]: { manifest: { id: CONFIG_APP, version: '1.0.0' }, source: 'code' },
        [MARKETPLACE_ROW]: { manifest: { id: MARKETPLACE_ROW, version: '1.0.0' }, source: 'marketplace' },
        [AUTHORED_BASE]: { manifest: { id: AUTHORED_BASE, version: '1.0.0' }, source: 'authored' },
    };
    const reads: string[] = [];
    const writes: string[] = [];
    const engine = {
        manifests: new Map([[CONFIG_APP, rows[CONFIG_APP].manifest]]),
        registry: {
            getPackage: (id: string) => rows[id],
            getObject: () => undefined,
        },
        async find(object: string) { reads.push(object); return []; },
        async insert(object: string) { writes.push(object); return {}; },
        async update(object: string, data: unknown, options?: unknown) {
            assertEngineUpdateDispatch(data, options);
            writes.push(object);
            return {};
        },
        async delete(object: string, options?: unknown) {
            assertEngineDeleteDispatch(options);
            writes.push(object);
            return true;
        },
    };
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const services: Record<string, unknown> = {
        manifest: { register: vi.fn() },
        auth: installerAuthService(),
        objectql: withInstallerGrants(engine),
        metadata: { getObject: async () => undefined },
        tenancy: { posture: 'single' },
    };
    const hooks = new Map<string, any>();
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    reads.length = 0;
    return { routes, reads, writes };
}

describe('sample-data doors — an app the server started from its own configuration', () => {
    for (const [door, route, act] of DOORS) {
        it(`${door}: 404 RESOURCE_NOT_FOUND that says the app starts from the server's configuration and what to do`, async () => {
            const { routes, writes } = await boot();
            const res = await routes.get(route)!(makeC(CONFIG_APP));

            expect(res.status).toBe(404);
            expect(res.payload.success).toBe(false);
            expect(res.payload.error.code).toBe('RESOURCE_NOT_FOUND');
            expect(res.payload.error.message).toBe(
                `${CONFIG_APP} is not a marketplace install: this server starts it from its own configuration, `
                + 'and its seed data loads when the server starts. '
                + `${act} applies only to an app installed from the marketplace. `
                + 'To load the seed data again, start the server on an empty database.',
            );
            expect(res.payload.error.message).not.toContain('No marketplace install for');
            expect(writes).toEqual([]);
        });

        it(`${door}: an id the server did not load from its configuration keeps "No marketplace install for …"`, async () => {
            const { routes, writes } = await boot();
            for (const id of [NOTHING, MARKETPLACE_ROW, AUTHORED_BASE]) {
                const res = await routes.get(route)!(makeC(id));
                expect([res.status, res.payload.error], id).toEqual([404, {
                    code: 'RESOURCE_NOT_FOUND',
                    message: `No marketplace install for ${id}.`,
                }]);
            }
            expect(writes).toEqual([]);
        });
    }
});

describe('isLoadedFromServerConfiguration — the registry row\'s own origin, nothing else', () => {
    const host = (objectql: unknown) => ({
        getService: <T>(name: string): T => {
            if (name !== 'objectql' || objectql === undefined) throw new Error(`no ${name}`);
            return objectql as T;
        },
    });

    it('true only for source "code"', () => {
        const engine = { registry: { getPackage: (id: string) => ({ source: id }) } };
        expect(['code', 'marketplace', 'authored', 'other'].map((id) => isLoadedFromServerConfiguration(host(engine), id)))
            .toEqual([true, false, false, false]);
    });

    it('false — the plain sentence — when the engine, its registry or the row cannot be read', () => {
        const throwing = { registry: { getPackage: () => { throw new Error('registry unavailable'); } } };
        expect([
            isLoadedFromServerConfiguration(host(undefined), 'x'),
            isLoadedFromServerConfiguration(host({}), 'x'),
            isLoadedFromServerConfiguration(host({ registry: { getPackage: () => undefined } }), 'x'),
            isLoadedFromServerConfiguration(host(throwing), 'x'),
        ]).toEqual([false, false, false, false]);
    });
});
