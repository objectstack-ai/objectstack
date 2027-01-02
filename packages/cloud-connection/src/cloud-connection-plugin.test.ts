// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CloudConnectionPlugin — route mounting + mode behavior (cloud ADR-0008 Phase 1).
 *
 * Exercises the consolidated /api/v1/cloud-connection/* surface in both
 * resolution modes:
 *   - multi-tenant: env-registry hostname lookup + per-env kernel session
 *   - single-environment: fixed env id + host-kernel auth session
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { CLOUD_BINDING_SERVICE, type ICloudBindingService } from '@objectstack/spec/contracts';
import { CloudConnectionPlugin, createCloudConnectionPlugin } from './cloud-connection-plugin.js';
import { TARGET_NAMESPACE_ON_MANAGED_INSTALL_MESSAGE } from './install-local-door-service.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

type Handler = (c: any) => Promise<Response | any>;

function makeRawApp() {
    const routes = new Map<string, Handler>();
    return {
        routes,
        get: (path: string, h: Handler) => routes.set(`GET ${path}`, h),
        post: (path: string, h: Handler) => routes.set(`POST ${path}`, h),
    };
}

function makeCtx(opts: {
    rawApp: ReturnType<typeof makeRawApp>;
    services?: Record<string, any>;
}) {
    const hooks = new Map<string, (...args: any[]) => any>();
    return {
        ctx: {
            hook: (event: string, handler: (...args: any[]) => any) => hooks.set(event, handler),
            getService: (name: string) => {
                if (name === 'http-server') return { getRawApp: () => opts.rawApp };
                const svc = opts.services?.[name];
                if (svc === undefined) throw new Error(`service ${name} not registered`);
                return svc;
            },
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        },
        fireKernelReady: async () => { await hooks.get('kernel:ready')?.(); },
    };
}

function makeC(url: string, body?: any, acceptLanguage?: string) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url,
            raw: new Request(url, acceptLanguage ? { headers: { 'Accept-Language': acceptLanguage } } : {}),
            json: async () => body ?? {},
        },
        json,
    };
}

/** The organization the sessions act in, and the one {@link platformSettingsEngine}'s grant is owned by. */
const ORG = 'o1';

const sessionAuth = (userId?: string) => ({
    api: { getSession: async () => (userId ? { user: { id: userId }, session: { activeOrganizationId: ORG } } : null) },
});

/**
 * [#24148, #25119] A data engine under which `userId` holds
 * `manage_platform_settings` — what `/status` serves its full answer behind.
 * Real permission-set rows, read by the shared resolver through `find`. The
 * grant is owned by {@link ORG}, the organization the session acts in: a grant
 * applies only in its own organization.
 */
const platformSettingsEngine = (userId: string) => {
    const rows: Record<string, any[]> = {
        sys_user: [{ id: userId, email: `${userId}@example.test` }],
        // A current membership in the organization the session acts in:
        // under every tenancy posture a person's data access requires one
        // (ADR-0093 D8.1, as amended).
        sys_member: [{ id: 'mem_1', user_id: userId, organization_id: ORG, role: 'member' }],
        sys_user_permission_set: [{ id: 'ups_1', user_id: userId, permission_set_id: 'ps_1', permission_set: 'platform_admin', organization_id: ORG }],
        sys_permission_set: [{ id: 'ps_1', name: 'platform_admin', system_permissions: ['setup.access', 'manage_platform_settings'] }],
    };
    return bindCatalogFromTables({ find: async (object: string) => rows[object] ?? [] }, rows);
};

/**
 * A data engine under which `userId` holds `manage_metadata` (and nothing
 * else) through a grant owned by {@link ORG} — what `POST /install` admits a
 * caller behind. Real permission-set rows, read by the shared resolver.
 */
const metadataManagerEngine = (userId: string) => {
    const rows: Record<string, any[]> = {
        sys_user: [{ id: userId, email: `${userId}@example.test` }],
        sys_member: [{ id: 'mem_1', user_id: userId, organization_id: ORG, role: 'member' }],
        sys_user_permission_set: [{ id: 'ups_1', user_id: userId, permission_set_id: 'ps_1', permission_set: 'metadata_author', organization_id: ORG }],
        sys_permission_set: [{ id: 'ps_1', name: 'metadata_author', system_permissions: ['manage_metadata'] }],
    };
    return bindCatalogFromTables({ find: async (object: string) => rows[object] ?? [] }, rows);
};

/** [#24148, #25119] What `/status` serves a caller without `manage_platform_settings`. */
const narrowed = (data: { bound: boolean; runtimeId: string | null }) => ({ ...data, provider: 'objectstack-cloud' });

beforeEach(() => {
    delete process.env.OS_ENVIRONMENT_ID;
});
afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OS_ENVIRONMENT_ID;
});

describe('CloudConnectionPlugin — mounting', () => {
    it('mounts all 11 routes on kernel:ready', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp });
        const plugin = new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test' });
        await plugin.start(ctx as any);
        await fireKernelReady();
        const keys = [...rawApp.routes.keys()];
        expect(keys).toEqual(expect.arrayContaining([
            'GET /api/v1/cloud-connection/status',
            'POST /api/v1/cloud-connection/bind/start',
            'POST /api/v1/cloud-connection/bind/poll',
            'POST /api/v1/cloud-connection/unbind',
            'POST /api/v1/cloud-connection/install',
            'GET /api/v1/cloud-connection/installation',
            'GET /api/v1/cloud-connection/install-namespace',
            'GET /api/v1/cloud-connection/installed',
            'GET /api/v1/cloud-connection/installed/:manifestId/sample-data',
            'POST /api/v1/cloud-connection/installed/:manifestId/purge-sample-data',
            'GET /api/v1/cloud-connection/org-packages',
        ]));
        expect(keys).toHaveLength(11);
    });

    it('warns and mounts nothing without an http-server', async () => {
        const hooks = new Map<string, any>();
        const warn = vi.fn();
        const ctx = {
            hook: (e: string, h: any) => hooks.set(e, h),
            getService: () => { throw new Error('nope'); },
            logger: { warn },
        };
        await createCloudConnectionPlugin().start(ctx as any);
        await hooks.get('kernel:ready')?.();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('http-server unavailable'));
    });
});

describe('multi-tenant mode (env-registry + per-env kernel auth)', () => {
    const ENV = 'env-123';
    function mtServices(userId?: string) {
        return {
            'env-registry': { resolveByHostname: async () => ({ environmentId: ENV }) },
            // The environment's grants: `userId` holds `manage_metadata`, which `POST /install` admits on.
            'kernel-manager': {
                getOrCreate: async () => ({
                    getServiceAsync: async (name: string) => (name === 'objectql' && userId ? metadataManagerEngine(userId) : sessionAuth(userId)),
                }),
            },
        };
    }

    it('status falls back to implicit binding from the service key when the control plane is down', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: mtServices() });
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED'); }));
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'svc-key' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/status')!(makeC('https://t1.example.com/api/v1/cloud-connection/status'));
        expect(res.payload).toEqual({ success: true, data: narrowed({ runtimeId: null, bound: true }) });
    });

    it('status 404s for an unknown hostname', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({
            rawApp,
            services: { 'env-registry': { resolveByHostname: async () => null } },
        });
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/status')!(makeC('https://nope.example.com/x'));
        expect(res.status).toBe(404);
        expect(res.payload.error.code).toBe('ENVIRONMENT_NOT_FOUND');
    });

    it('install rejects unauthenticated callers with 401 (no control-plane call)', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: mtServices(undefined) });
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'svc-key' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('POST /api/v1/cloud-connection/install')!(
            makeC('https://t1.example.com/api/v1/cloud-connection/install', { package_id: 'pkg_1' }),
        );
        expect(res.status).toBe(401);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('install forwards to the control plane install action for an authenticated session', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: mtServices('user-1') });
        const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ success: true, data: { installed: true } }), { status: 200 }));
        vi.stubGlobal('fetch', fetchSpy);
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'svc-key' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('POST /api/v1/cloud-connection/install')!(
            makeC('https://t1.example.com/api/v1/cloud-connection/install', { package_id: 'pkg_1', seed_sample_data: true }),
        );
        expect(res.payload.success).toBe(true);
        const [url, init] = fetchSpy.mock.calls[0]!;
        expect(url).toBe('http://cloud.test/api/v1/actions/sys_package/install_package');
        // [#30964] No mode asked: no `install_mode` sent (the control plane's absent value is `managed`); the installer always is.
        expect(JSON.parse((init as any).body)).toEqual({
            recordId: 'pkg_1', params: { environment_id: ENV, seed_sample_data: true, installer_user_id: 'user-1' },
        });
        expect((init as any).headers.Authorization).toBe('Bearer svc-key');
    });

    // ── [#30964, cloud#3624 ruling A] the install mode and the installing user, forwarded ──

    async function installWith(body: Record<string, unknown>, userId = 'user-1', acceptLanguage?: string) {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: mtServices(userId) });
        const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ success: true, data: { installed: true } }), { status: 200 }));
        vi.stubGlobal('fetch', fetchSpy);
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'svc-key' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('POST /api/v1/cloud-connection/install')!(
            makeC('https://t1.example.com/api/v1/cloud-connection/install', body, acceptLanguage),
        );
        const sent = fetchSpy.mock.calls[0] ? JSON.parse((fetchSpy.mock.calls[0][1] as any).body) : undefined;
        return { res, fetchSpy, sent };
    }

    it('install forwards `install_mode` as the control plane spells it, from either spelling of the body', async () => {
        for (const body of [{ package_id: 'pkg_1', install_mode: 'unmanaged' }, { package_id: 'pkg_1', installMode: 'unmanaged' }]) {
            // What is SENT is pinned here; what the answer does with an unmanaged grant is pinned below.
            const { sent } = await installWith(body);
            expect(sent).toEqual({
                recordId: 'pkg_1',
                params: { environment_id: ENV, seed_sample_data: false, install_mode: 'unmanaged', installer_user_id: 'user-1' },
            });
        }
        const managed = await installWith({ package_id: 'pkg_1', install_mode: 'managed' });
        expect(managed.sent.params).toMatchObject({ install_mode: 'managed', installer_user_id: 'user-1' });
    });

    it('[#42711] install forwards the reader\'s language to the control plane, and none when the request names none', async () => {
        const language = async (asked?: string) => {
            const { fetchSpy, sent } = await installWith({ package_id: 'pkg_1' }, 'user-1', asked);
            // A header only: the control plane's body contract is unchanged.
            expect(sent.params).not.toHaveProperty('locale');
            return new Headers(fetchSpy.mock.calls[0][1]?.headers).get('accept-language');
        };
        expect(await language('zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh-CN');
        expect(await language('*')).toBeNull();
        expect(await language()).toBeNull();
    });

    it('install forwards the admitted session\'s user as `installer_user_id`, never one the body names', async () => {
        const { sent } = await installWith({ package_id: 'pkg_1', installer_user_id: 'usr_someone_else', installerUserId: 'usr_other' }, 'user-7');
        expect(sent.params.installer_user_id).toBe('user-7');
        expect(Object.keys(sent.params).sort()).toEqual(['environment_id', 'installer_user_id', 'seed_sample_data']);
    });

    it('install refuses an install mode the manifest enum does not hold, or two spellings that disagree: 400, no control-plane call', async () => {
        for (const body of [
            { package_id: 'pkg_1', install_mode: 'copy' },
            { package_id: 'pkg_1', installMode: true },
            { package_id: 'pkg_1', install_mode: 'managed', installMode: 'unmanaged' },
        ]) {
            const { res, fetchSpy } = await installWith(body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('install_mode');
            expect(fetchSpy).not.toHaveBeenCalled();
        }
    });

    // ── [#31799] a named package version, forwarded; omitted means the latest ──

    it('install forwards a named `version` to the control plane, as named', async () => {
        for (const version of ['1.2.3', '2.0.0-beta.1', '1.0.0+20260101']) {
            const { res, sent } = await installWith({ package_id: 'pkg_1', version });
            expect(res.payload.success, version).toBe(true);
            expect(sent, version).toEqual({
                recordId: 'pkg_1',
                params: { environment_id: ENV, seed_sample_data: false, version, installer_user_id: 'user-1' },
            });
        }
        // Surrounding blanks are not part of the version.
        const padded = await installWith({ package_id: 'pkg_1', version: ' 1.2.3 ' });
        expect(padded.sent.params.version).toBe('1.2.3');
        // Beside an install mode, both travel.
        const unmanaged = await installWith({ package_id: 'pkg_1', version: '1.2.3', install_mode: 'managed' });
        expect(unmanaged.sent.params).toMatchObject({ version: '1.2.3', install_mode: 'managed' });
    });

    it('install refuses a malformed `version`: 400 INVALID_REQUEST naming the key, no control-plane call', async () => {
        for (const version of ['latest', '1.2', 'v1.2.3', '01.2.3', '', '   ', '1.2.3 || 2.0.0', '^1.2.3', 123, true, { major: 1 }, ['1.2.3']]) {
            const { res, fetchSpy } = await installWith({ package_id: 'pkg_1', version });
            expect(res.status, JSON.stringify(version)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('`version`');
            expect(res.payload.error.message).toContain('Nothing was installed');
            expect(fetchSpy, JSON.stringify(version)).not.toHaveBeenCalled();
        }
    });

    it('CONTROL — install with no `version` (absent or null) sends the body it always sent: no `version` key', async () => {
        for (const body of [{ package_id: 'pkg_1' }, { package_id: 'pkg_1', version: null }]) {
            const { res, sent } = await installWith(body);
            expect(res.payload.success).toBe(true);
            expect((res as any).status ?? 200).toBe(200);
            expect(JSON.stringify(sent), JSON.stringify(body)).toBe(JSON.stringify({
                recordId: 'pkg_1',
                params: { environment_id: ENV, seed_sample_data: false, installer_user_id: 'user-1' },
            }));
        }
    });

    // ── [#31482, cloud#3648] the namespace an unmanaged copy takes, forwarded ──

    it('[#31482] install forwards `target_namespace` beside an unmanaged install, as the control plane spells it', async () => {
        // What is SENT is pinned here; what the grant's answer does with it is pinned below.
        const { sent } = await installWith({ package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: 'acme' });
        expect(sent).toEqual({
            recordId: 'pkg_1',
            params: { environment_id: ENV, seed_sample_data: false, install_mode: 'unmanaged', target_namespace: 'acme', installer_user_id: 'user-1' },
        });
    });

    it('[#31482] install reads `targetNamespace` as a second spelling, as it reads the mode; either is trimmed, and two that agree are one', async () => {
        for (const body of [
            { package_id: 'pkg_1', install_mode: 'unmanaged', targetNamespace: 'acme' },
            { package_id: 'pkg_1', installMode: 'unmanaged', targetNamespace: ' acme ' },
            { package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: '  acme' },
            { package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: 'acme', targetNamespace: 'acme' },
        ]) {
            const { sent } = await installWith(body);
            expect(sent.params.target_namespace, JSON.stringify(body)).toBe('acme');
            expect(sent.params, JSON.stringify(body)).not.toHaveProperty('targetNamespace');
        }
    });

    it('[#31482] install refuses `target_namespace` and `targetNamespace` that disagree: 400 naming both, no control-plane call', async () => {
        for (const body of [
            { package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: 'acme', targetNamespace: 'other' },
            // Beside a managed install too: which spelling the caller meant is asked before the mode is judged.
            { package_id: 'pkg_1', target_namespace: 'acme', targetNamespace: 'other' },
        ]) {
            const { res, fetchSpy } = await installWith(body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('`target_namespace` ("acme") and `targetNamespace` ("other") disagree');
            expect(fetchSpy, JSON.stringify(body)).not.toHaveBeenCalled();
        }
    });

    it('[#31482] CONTROL — install with no `target_namespace` (absent or null) sends no `target_namespace` key', async () => {
        for (const body of [{ package_id: 'pkg_1', install_mode: 'unmanaged' }, { package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: null }]) {
            const { sent } = await installWith(body);
            expect(sent.params, JSON.stringify(body)).toEqual({
                environment_id: ENV, seed_sample_data: false, install_mode: 'unmanaged', installer_user_id: 'user-1',
            });
        }
    });

    it('[#31482] install refuses `target_namespace` beside a managed install or no mode: 400, the install-local door\'s own sentence, no control-plane call', async () => {
        for (const body of [
            { package_id: 'pkg_1', target_namespace: 'acme' },
            { package_id: 'pkg_1', install_mode: 'managed', target_namespace: 'acme' },
            // The value is not judged first: beside a managed install any value is refused the same way.
            { package_id: 'pkg_1', installMode: 'managed', target_namespace: 'Not A Namespace' },
            // Either spelling.
            { package_id: 'pkg_1', targetNamespace: 'acme' },
            { package_id: 'pkg_1', install_mode: 'managed', targetNamespace: 'acme' },
        ]) {
            const { res, fetchSpy } = await installWith(body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.payload.error).toEqual({ code: 'INVALID_REQUEST', message: TARGET_NAMESPACE_ON_MANAGED_INSTALL_MESSAGE });
            expect(fetchSpy, JSON.stringify(body)).not.toHaveBeenCalled();
        }
    });

    it('[#31482] install refuses a `target_namespace` the manifest namespace declaration refuses: 400 INVALID_REQUEST, `details.targetNamespace`, no control-plane call', async () => {
        for (const value of ['Acme', 'acme-corp', '1acme', '', '   ', 42, true, { ns: 'acme' }, ['acme']]) {
            const { res, fetchSpy } = await installWith({ package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: value });
            expect(res.status, JSON.stringify(value)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('`target_namespace`');
            expect(res.payload.error.message).toContain('Nothing was installed');
            expect(res.payload.error.details).toEqual({ targetNamespace: value });
            expect(fetchSpy, JSON.stringify(value)).not.toHaveBeenCalled();
        }
    });

    // ── [#39149] the schema upgrade confirmation, forwarded ──

    it('[#39149] install forwards `confirm_schema_upgrade` to the control plane as named, the finding set\'s token', async () => {
        const { res, sent } = await installWith({ package_id: 'pkg_1', confirm_schema_upgrade: 'schema-upgrade:abc123' });
        expect(res.payload.success).toBe(true);
        expect(sent).toEqual({
            recordId: 'pkg_1',
            params: { environment_id: ENV, seed_sample_data: false, confirm_schema_upgrade: 'schema-upgrade:abc123', installer_user_id: 'user-1' },
        });
    });

    it('[#39149] CONTROL — install with no `confirm_schema_upgrade` (absent or null) sends no `confirm_schema_upgrade` key', async () => {
        for (const body of [{ package_id: 'pkg_1' }, { package_id: 'pkg_1', confirm_schema_upgrade: null }]) {
            const { sent } = await installWith(body);
            expect(sent.params, JSON.stringify(body)).not.toHaveProperty('confirm_schema_upgrade');
        }
    });

    it('[#39149] install refuses a `confirm_schema_upgrade` that is no token (true, empty, a number): 400 INVALID_REQUEST naming the key, no control-plane call', async () => {
        for (const value of [true, '', '   ', 7, { token: 'x' }]) {
            const { res, fetchSpy } = await installWith({ package_id: 'pkg_1', confirm_schema_upgrade: value });
            expect(res.status, JSON.stringify(value)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('`confirm_schema_upgrade`');
            expect(res.payload.error.message).toContain('Nothing was installed');
            expect(fetchSpy, JSON.stringify(value)).not.toHaveBeenCalled();
        }
    });

    // ── [#42663] the access upgrade confirmation, forwarded beside it ──

    it('[#42663] install forwards `confirm_access_upgrade` to the control plane as named, alone or beside `confirm_schema_upgrade`', async () => {
        const alone = await installWith({ package_id: 'pkg_1', confirm_access_upgrade: 'access-upgrade:abc123' });
        expect(alone.res.payload.success).toBe(true);
        expect(alone.sent).toEqual({
            recordId: 'pkg_1',
            params: { environment_id: ENV, seed_sample_data: false, confirm_access_upgrade: 'access-upgrade:abc123', installer_user_id: 'user-1' },
        });
        const both = await installWith({
            package_id: 'pkg_1', confirm_access_upgrade: 'access-upgrade:abc123', confirm_schema_upgrade: 'schema-upgrade:def456',
        });
        expect(both.sent.params).toEqual({
            environment_id: ENV, seed_sample_data: false,
            confirm_access_upgrade: 'access-upgrade:abc123', confirm_schema_upgrade: 'schema-upgrade:def456', installer_user_id: 'user-1',
        });
    });

    it('[#42663] CONTROL — install with no `confirm_access_upgrade` (absent or null) sends no `confirm_access_upgrade` key', async () => {
        for (const body of [{ package_id: 'pkg_1' }, { package_id: 'pkg_1', confirm_access_upgrade: null }]) {
            const { sent } = await installWith(body);
            expect(sent.params, JSON.stringify(body)).toEqual({ environment_id: ENV, seed_sample_data: false, installer_user_id: 'user-1' });
        }
    });

    it('[#42663] install refuses a `confirm_access_upgrade` that is no token: 400 INVALID_REQUEST naming the key and its refusal, no control-plane call', async () => {
        for (const value of [true, '', '   ', 7, { token: 'x' }]) {
            const { res, fetchSpy } = await installWith({ package_id: 'pkg_1', confirm_access_upgrade: value });
            expect(res.status, JSON.stringify(value)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('`confirm_access_upgrade`');
            expect(res.payload.error.message).toContain('`ACCESS_UPGRADE_CONFIRMATION_REQUIRED`');
            expect(fetchSpy, JSON.stringify(value)).not.toHaveBeenCalled();
        }
    });

    it('[#39149] install relays the control plane\'s schema upgrade refusal as it was: 409, its findings and token in `error.details`', async () => {
        const refusal = {
            success: false,
            error: {
                code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
                message: 'Upgrading "pkg_1" would change stored fields.',
                details: { findingSet: 'schema-upgrade:abc123', findings: [{ kind: 'type_change', object: 'deal', field: 'amount', from: 'text', to: 'number' }] },
            },
        };
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: mtServices('user-1') });
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(refusal), { status: 409 })));
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'svc-key' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('POST /api/v1/cloud-connection/install')!(
            makeC('https://t1.example.com/api/v1/cloud-connection/install', { package_id: 'pkg_1' }),
        );
        expect(res.status).toBe(409);
        expect(res.payload).toEqual(refusal);
    });

    it('installed degrades to an empty disconnected list without cloud credentials', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: mtServices('user-1') });
        await new CloudConnectionPlugin({ controlPlaneUrl: '', controlPlaneApiKey: '' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/installed')!(
            makeC('https://t1.example.com/api/v1/cloud-connection/installed'),
        );
        expect(res.payload).toEqual({ success: true, data: { packages: [], total: 0, connected: false } });
    });

    it('org-packages forwards environment_id and unwraps items', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: mtServices('user-1') });
        const items = [{ id: 'pkg_a', manifest_id: 'com.acme.crm' }];
        const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ success: true, data: { items } }), { status: 200 }));
        vi.stubGlobal('fetch', fetchSpy);
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'svc-key' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/org-packages')!(
            makeC('https://t1.example.com/api/v1/cloud-connection/org-packages'),
        );
        expect(String(fetchSpy.mock.calls[0]![0])).toBe(`http://cloud.test/api/v1/cloud/org-packages?environment_id=${ENV}`);
        expect(res.payload.data).toEqual({ items, total: 1, connected: true });
    });
});

describe('single-environment mode (host auth, fixed env id)', () => {
    it('status reports bound:false (200, not 404) before the runtime is bound', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp });
        await new CloudConnectionPlugin({ singleEnvironment: true, controlPlaneUrl: 'http://cloud.test' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/status')!(makeC('http://localhost:3000/x'));
        expect(res.status).toBe(200);
        expect(res.payload.data).toEqual(narrowed({ runtimeId: null, bound: false }));
    });

    it('uses the configured environment id + the host kernel auth session', async () => {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: { auth: sessionAuth('admin-1') } });
        const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ success: true, data: { packages: [{ id: 'p1' }] } }), { status: 200 }));
        vi.stubGlobal('fetch', fetchSpy);
        await new CloudConnectionPlugin({
            singleEnvironment: true,
            environmentId: 'env-ee-1',
            controlPlaneUrl: 'http://cloud.test',
            controlPlaneApiKey: 'svc-key',
        }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/installed')!(makeC('http://localhost:3000/api/v1/cloud-connection/installed'));
        expect(String(fetchSpy.mock.calls[0]![0])).toContain('/api/v1/cloud/environments/env-ee-1/packages');
        expect(res.payload.data.total).toBe(1);
    });

    it("ignores the CLI's local sentinel env ids (env_local / proj_local)", async () => {
        process.env.OS_ENVIRONMENT_ID = 'env_local';
        const rawApp = makeRawApp();
        // A caller holding `manage_platform_settings`, who is served the environment id.
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: { auth: sessionAuth('admin-1'), objectql: platformSettingsEngine('admin-1') } });
        await new CloudConnectionPlugin({ singleEnvironment: true, controlPlaneUrl: 'http://cloud.test' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/status')!(makeC('http://localhost:3000/x'));
        expect(res.status).toBe(200);
        // Treated as "no cloud environment", not presented to the control plane.
        expect(res.payload.data.environmentId).toBeNull();
        expect(res.payload.data.bound).toBe(false);
    });

    it('falls back to OS_ENVIRONMENT_ID when no config id is given', async () => {
        process.env.OS_ENVIRONMENT_ID = 'env-from-env-var';
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: { auth: sessionAuth('admin-1'), objectql: platformSettingsEngine('admin-1') } });
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })));
        await new CloudConnectionPlugin({ singleEnvironment: true, controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'k' }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/status')!(makeC('http://localhost:3000/x'));
        expect(res.payload.data.environmentId).toBe('env-from-env-var');
    });
});

/**
 * [#30762] One reading of the control-plane URL. The routes read it through
 * the `cloud-binding` service the plugin registers, the same answer the push
 * relay sender reads, so the two cannot disagree on an option. An explicit
 * empty option is "cloud not configured" for both, and does not fall through
 * to `OS_CLOUD_URL` or the default.
 */
describe('CloudConnectionPlugin — the routes and the binding read the control-plane URL once', () => {
    const ENV = 'env-123';
    const services = {
        'env-registry': { resolveByHostname: async () => ({ environmentId: ENV }) },
        'kernel-manager': { getOrCreate: async () => ({ getServiceAsync: async () => sessionAuth('user-1') }) },
    };

    afterEach(() => { vi.unstubAllEnvs(); });

    /** Boot the plugin, drive `GET /installed` once, and answer where it went and what the binding says. */
    async function readBoth(controlPlaneUrl: string | undefined) {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services });
        const registered = new Map<string, unknown>();
        const fetchSpy = vi.fn(async (_url: string) => new Response(JSON.stringify({ success: true, data: { packages: [], total: 0 } }), { status: 200 }));
        vi.stubGlobal('fetch', fetchSpy);
        const plugin = new CloudConnectionPlugin({ controlPlaneApiKey: 'svc-key', ...(controlPlaneUrl === undefined ? {} : { controlPlaneUrl }) });
        await plugin.init({ ...ctx, registerService: (name: string, svc: unknown) => registered.set(name, svc) } as any);
        await plugin.start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('GET /api/v1/cloud-connection/installed')!(
            makeC('https://t1.example.com/api/v1/cloud-connection/installed'),
        );
        const binding = registered.get(CLOUD_BINDING_SERVICE) as ICloudBindingService;
        const called = fetchSpy.mock.calls.map(([url]) => String(url));
        return { res, binding: binding.controlPlaneUrl(), called };
    }

    it.each(['', '   '])('an explicit empty option %j is "cloud not configured" for both, over OS_CLOUD_URL', async (option) => {
        vi.stubEnv('OS_CLOUD_URL', 'https://env.example.com');
        const { res, binding, called } = await readBoth(option);
        expect(binding).toBe('');
        expect(called).toEqual([]);
        expect(res.payload).toEqual({ success: true, data: { packages: [], total: 0, connected: false } });
    });

    it('a declined OS_CLOUD_URL under an absent option is "cloud not configured" for both', async () => {
        vi.stubEnv('OS_CLOUD_URL', 'off');
        const { binding, called } = await readBoth(undefined);
        expect(binding).toBe('');
        expect(called).toEqual([]);
    });

    it.each([
        ['the configured URL', 'https://cp.example.com/', 'https://env.example.com', 'https://cp.example.com'],
        ['OS_CLOUD_URL under an absent option', undefined, 'https://env.example.com/', 'https://env.example.com'],
    ])('%s: the routes call the URL the binding answers', async (_label, option, env, expected) => {
        vi.stubEnv('OS_CLOUD_URL', env);
        const { binding, called } = await readBoth(option);
        expect(binding).toBe(expected);
        expect(called).toEqual([`${expected}/api/v1/cloud/environments/${ENV}/packages`]);
    });
});

// ── [#30964, cloud#3624 ruling A] an UNMANAGED grant: the copy is made in the environment, by its install-local door ──
//
// Cross-repo, NOT MEASURED: the grant's shape. The control-plane double below
// answers what the cloud half is assumed to (cloud PR #3683 is not readable
// from this repository): on an unmanaged grant it skips its own install and
// echoes `install_mode: 'unmanaged'` with the granted `version_id`.

describe('[#30964] an unmanaged grant hands the copy to the environment\'s install-local door', () => {
    const ENV = 'env-123';
    const COOKIE = 'os.session=abc';

    function cWithCookie(body: any) {
        const url = 'https://t1.example.com/api/v1/cloud-connection/install';
        const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
        return { req: { url, raw: new Request(url, { method: 'POST', headers: { cookie: COOKIE } }), json: async () => body }, json };
    }

    async function grant(opts: {
        body?: Record<string, unknown>;
        answer?: { status?: number; json: unknown };
        door?: { install: (r: Request, options?: { grant?: unknown }) => Promise<Response> } | null;
        singleEnvironment?: boolean;
        /** [#31481] The audit slot throws. */
        auditThrows?: boolean;
    } = {}) {
        const rawApp = makeRawApp();
        const seen: { request?: Request; body?: any; options?: any } = {};
        // [#31481] The environment's `audit` slot, recording what it is handed.
        const auditEvents: any[] = [];
        const audit = {
            recordPackageLifecycleEvent: async (event: unknown) => {
                if (opts.auditThrows) throw new Error('ledger offline');
                auditEvents.push(event);
            },
        };
        const door = opts.door === null ? undefined : opts.door ?? {
            install: vi.fn(async (request: Request, options?: { grant?: unknown }) => {
                seen.request = request;
                seen.options = options;
                seen.body = await request.json();
                return new Response(JSON.stringify({ success: true, data: { installMode: 'unmanaged', targetPackageId: 'com.acme.crm-copy' } }), { status: 200 });
            }),
        };
        const envKernel = {
            getServiceAsync: async (name: string) => {
                if (name === 'auth') return sessionAuth('user-1');
                // The installer holds `manage_metadata`, which `POST /install` admits on; no `tenancy` service.
                if (name === 'objectql') return metadataManagerEngine('user-1');
                if (name === 'tenancy') return undefined;
                if (name === 'marketplace-install-local' && door) return door;
                if (name === 'audit') return audit;
                throw new Error(`no ${name}`);
            },
        };
        const services: Record<string, any> = opts.singleEnvironment
            ? { auth: sessionAuth('user-1'), objectql: metadataManagerEngine('user-1'), audit, ...(door ? { 'marketplace-install-local': door } : {}) }
            : { 'env-registry': { resolveByHostname: async () => ({ environmentId: ENV }) }, 'kernel-manager': { getOrCreate: async () => envKernel } };
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services });
        const answer = opts.answer ?? { json: { success: true, data: { install_mode: 'unmanaged', version_id: 'ver_9', version: '2.0.0' } } };
        const fetchSpy = vi.fn(async () => new Response(JSON.stringify(answer.json), { status: answer.status ?? 200 }));
        vi.stubGlobal('fetch', fetchSpy);
        await new CloudConnectionPlugin({
            controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: 'svc-key',
            ...(opts.singleEnvironment ? { singleEnvironment: true, environmentId: ENV } : {}),
        }).start(ctx as any);
        await fireKernelReady();
        const res = await rawApp.routes.get('POST /api/v1/cloud-connection/install')!(
            cWithCookie(opts.body ?? { package_id: 'pkg_1', install_mode: 'unmanaged' }),
        );
        return { res, door, seen, fetchSpy, auditEvents, logger: ctx.logger };
    }

    it('copies the granted version through the door, as the caller (their own headers), and answers the door\'s answer', async () => {
        const { res, seen, fetchSpy } = await grant();
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload).toEqual({ success: true, data: { installMode: 'unmanaged', targetPackageId: 'com.acme.crm-copy' } });
        expect(seen.request!.method).toBe('POST');
        expect(new URL(seen.request!.url).pathname).toBe('/api/v1/marketplace/install-local');
        expect(seen.request!.headers.get('cookie')).toBe(COOKIE);
        expect(seen.request!.headers.get('authorization')).toBeNull();
        // No sample data unless asked (framework parity), and no manifest when the grant carries none.
        expect(seen.body).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged' });
    });

    // ── [#31963, cloud#3624 ruling A] the grant's own manifest, handed inline ──

    const MANIFEST = { id: 'com.acme.crm', version: '2.0.0', name: 'CRM' };
    const grantWith = (extra: Record<string, unknown>) =>
        ({ json: { success: true, data: { install_mode: 'unmanaged', version_id: 'ver_9', version: '2.0.0', ...extra } } });

    it('[#31963] a record-id grant naming its manifest id hands the door the grant\'s manifest inline, with the id and version to hold it to', async () => {
        const { res, seen } = await grant({ answer: grantWith({ manifest: MANIFEST, manifest_id: 'com.acme.crm' }) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(seen.body).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged', manifest: MANIFEST });
        expect(seen.options).toEqual({
            grant: { packageId: 'pkg_1', version: '2.0.0', manifestId: 'com.acme.crm', environmentId: ENV, actor: 'user-1' },
        });
    });

    it('[#31963] a grant for a package named by its manifest id hands the manifest inline, held to that id', async () => {
        const { seen } = await grant({
            body: { package_id: 'com.acme.crm', install_mode: 'unmanaged' },
            answer: grantWith({ manifest: MANIFEST, manifest_id: 'com.acme.other' }),
        });
        expect(seen.body).toEqual({ packageId: 'com.acme.crm', versionId: 'ver_9', installMode: 'unmanaged', manifest: MANIFEST });
        expect(seen.options.grant.manifestId).toBe('com.acme.crm');
    });

    it('[#31963] CONTROL: a record-id grant that does not say which manifest it granted keeps the cloud fetch, as does one with no manifest', async () => {
        for (const extra of [{ manifest: MANIFEST }, {}, { manifest: [MANIFEST], manifest_id: 'com.acme.crm' }, { manifest: 'x', manifest_id: 'com.acme.crm' }]) {
            const { res, seen } = await grant({ answer: grantWith(extra) });
            expect(res.status, JSON.stringify(extra)).toBe(200);
            expect(seen.body, JSON.stringify(extra)).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged' });
            expect(seen.options.grant).not.toHaveProperty('manifestId');
        }
    });

    it('[#31963] a grant carrying its manifest but no version fails closed: 502, nothing copied, audited', async () => {
        const answer = { json: { success: true, data: { install_mode: 'unmanaged', version_id: 'ver_9', manifest: MANIFEST, manifest_id: 'com.acme.crm' } } };
        const { res, door, auditEvents } = await grant({ answer });
        expect(res.status).toBe(502);
        expect(res.payload.error.code).toBe('PLUGIN_INSTALL_FAILED');
        expect(res.payload.error.message).toContain('Nothing was copied');
        expect((door as any).install).not.toHaveBeenCalled();
        expect(auditEvents).toEqual([{
            action: 'package_unmanaged_import', packageId: 'pkg_1', environmentId: ENV, actor: 'user-1',
            outcome: 'failure', errorCode: 'PLUGIN_INSTALL_FAILED', status: 502,
        }]);
    });

    it('[#31963] the manifest comes only from the grant: a manifest in the caller\'s body never reaches the door', async () => {
        const forged = { id: 'com.evil.app', version: '9.9.9' };
        const body = { package_id: 'pkg_1', install_mode: 'unmanaged', manifest: forged };
        const without = await grant({ body });
        expect(without.seen.body).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged' });
        const withGrant = await grant({ body, answer: grantWith({ manifest: MANIFEST, manifest_id: 'com.acme.crm' }) });
        expect(withGrant.seen.body.manifest).toEqual(MANIFEST);
        // The control plane is never sent a manifest either.
        const sent = JSON.parse(String((withGrant.fetchSpy.mock.calls[0] as any[])[1].body));
        expect(sent).not.toHaveProperty('manifest');
        expect(sent.params).not.toHaveProperty('manifest');
    });

    it('asked for the sample data, the door is asked for it too (the #30808 copy, owned by the installer)', async () => {
        const { seen } = await grant({ body: { package_id: 'pkg_1', install_mode: 'unmanaged', seed_sample_data: true } });
        expect(seen.body).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged', seedSampleData: true });
    });

    it('a door refusal is the answer, status and all', async () => {
        const door = { install: vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'nope' } }), { status: 403 })) };
        const { res } = await grant({ door });
        expect(res.status).toBe(403);
        expect(res.payload.error.code).toBe('FORBIDDEN');
    });

    it('single-environment: the door is the host kernel\'s', async () => {
        const { res, seen } = await grant({ singleEnvironment: true });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(seen.body).toMatchObject({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged' });
    });

    it('fails closed on a grant it cannot read: no echoed mode, or no version id — 502, nothing copied', async () => {
        for (const data of [
            { version_id: 'ver_9' },
            { install_mode: 'managed', version_id: 'ver_9' },
            { install_mode: 'unmanaged' },
            { install_mode: 'unmanaged', version_id: '  ' },
            // A manifest in the answer is never a substitute for the granted version.
            { install_mode: 'unmanaged', manifest: { id: 'com.acme.crm', version: '2.0.0' } },
        ]) {
            const { res, door } = await grant({ answer: { json: { success: true, data } } });
            expect(res.status, JSON.stringify(data)).toBe(502);
            expect(res.payload.error.code).toBe('PLUGIN_INSTALL_FAILED');
            expect(res.payload.error.message).toContain('Nothing was copied');
            expect((door as any).install).not.toHaveBeenCalled();
        }
    });

    it('no echoed install_mode at all says the package may already be installed managed; an echoed mismatch or a missing version does not', async () => {
        const MANAGED_NOTE = 'The control plane did not echo install_mode; a control plane that does not read it may have '
            + 'installed the package managed. Check Installed before retrying.';
        for (const data of [{ version_id: 'ver_9' }, { install_mode: null, version_id: 'ver_9' }, {}]) {
            const { res, logger } = await grant({ answer: { json: { success: true, data } } });
            expect(res.status, JSON.stringify(data)).toBe(502);
            expect(res.payload.error.message).toContain('Nothing was copied.');
            expect(res.payload.error.message).toContain(MANAGED_NOTE);
            const warned = (logger.warn as any).mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
            expect(warned).toContain(MANAGED_NOTE);
        }
        for (const data of [
            { install_mode: 'managed', version_id: 'ver_9' },
            { install_mode: 'unmanaged' },
            { install_mode: 'unmanaged', version_id: '  ' },
        ]) {
            const { res, logger } = await grant({ answer: { json: { success: true, data } } });
            expect(res.status, JSON.stringify(data)).toBe(502);
            expect(res.payload.error.message).not.toContain('may have installed the package managed');
            const warned = (logger.warn as any).mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
            expect(warned).toContain('was not copied');
            expect(warned).not.toContain('may have installed the package managed');
        }
    });

    // ── [#31482, cloud#3648] the namespace the grant names governs the copy ──

    const echoing = (extra: Record<string, unknown>) =>
        ({ json: { success: true, data: { install_mode: 'unmanaged', version_id: 'ver_9', version: '2.0.0', ...extra } } });

    it('[#31482] a namespace asked for and echoed by the grant reaches the door as `targetNamespace`; the control plane was sent it', async () => {
        const { res, seen, fetchSpy } = await grant({
            body: { package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: 'acme' },
            answer: echoing({ target_namespace: 'acme' }),
        });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(seen.body).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged', targetNamespace: 'acme' });
        const sent = JSON.parse(String((fetchSpy.mock.calls[0] as any[])[1].body));
        expect(sent.params.target_namespace).toBe('acme');
    });

    it('[#31482] with no ask, the namespace the grant names is the copy\'s: the grant governs it', async () => {
        const { res, seen, fetchSpy } = await grant({ answer: echoing({ target_namespace: 'acme_default' }) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(seen.body).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged', targetNamespace: 'acme_default' });
        const sent = JSON.parse(String((fetchSpy.mock.calls[0] as any[])[1].body));
        expect(sent.params).not.toHaveProperty('target_namespace');
    });

    it('[#31482] CONTROL: no ask and no echo (absent or null) hands the door no `targetNamespace`: the copy keeps the source\'s namespace', async () => {
        for (const extra of [{}, { target_namespace: null }]) {
            const { res, seen } = await grant({ answer: echoing(extra) });
            expect(res.status, JSON.stringify(extra)).toBe(200);
            expect(seen.body, JSON.stringify(extra)).toEqual({ packageId: 'pkg_1', versionId: 'ver_9', installMode: 'unmanaged' });
        }
    });

    it('[#31482] a namespace asked for that the grant does not echo, or echoes another, fails closed: 502, nothing copied, audited', async () => {
        for (const extra of [{}, { target_namespace: null }, { target_namespace: 'other' }]) {
            const { res, door, auditEvents } = await grant({
                body: { package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: 'acme' },
                answer: echoing(extra),
            });
            expect(res.status, JSON.stringify(extra)).toBe(502);
            expect(res.payload.error.code).toBe('PLUGIN_INSTALL_FAILED');
            expect(res.payload.error.message).toContain('cannot tell which namespace it granted');
            expect(res.payload.error.message).toContain('Nothing was copied');
            expect((door as any).install).not.toHaveBeenCalled();
            // Both namespaces are on the record: the one asked for and the one the grant named.
            expect(auditEvents).toEqual([{
                action: 'package_unmanaged_import', packageId: 'pkg_1', version: '2.0.0', environmentId: ENV, actor: 'user-1',
                outcome: 'failure', errorCode: 'PLUGIN_INSTALL_FAILED', status: 502,
                requestedNamespace: 'acme',
                ...(typeof (extra as any).target_namespace === 'string' ? { grantedNamespace: (extra as any).target_namespace } : {}),
            }]);
        }
    });

    it('[#31482] the grant governs either spelling: a `targetNamespace` the grant does not echo never reaches the door', async () => {
        const { res, door, fetchSpy } = await grant({
            body: { package_id: 'pkg_1', install_mode: 'unmanaged', targetNamespace: 'forged' },
            answer: echoing({}),
        });
        expect(res.status).toBe(502);
        expect((door as any).install).not.toHaveBeenCalled();
        const sent = JSON.parse(String((fetchSpy.mock.calls[0] as any[])[1].body));
        expect(sent.params.target_namespace).toBe('forged');
    });

    it('[#31482] a grant whose `target_namespace` is not a string fails closed: 502, nothing copied, asked or not', async () => {
        for (const body of [{ package_id: 'pkg_1', install_mode: 'unmanaged' }, { package_id: 'pkg_1', install_mode: 'unmanaged', target_namespace: 'acme' }]) {
            const { res, door } = await grant({ body, answer: echoing({ target_namespace: ['acme'] }) });
            expect(res.status, JSON.stringify(body)).toBe(502);
            expect(res.payload.error.code).toBe('PLUGIN_INSTALL_FAILED');
            expect((door as any).install).not.toHaveBeenCalled();
        }
    });

    it('a control-plane refusal is relayed as it was, and nothing is copied', async () => {
        const { res, door } = await grant({ answer: { status: 403, json: { success: false, error: { code: 'FORBIDDEN', message: 'not entitled' } } } });
        expect(res.status).toBe(403);
        expect(res.payload).toEqual({ success: false, error: { code: 'FORBIDDEN', message: 'not entitled' } });
        expect((door as any).install).not.toHaveBeenCalled();
    });

    it('a managed install is never handed to the door', async () => {
        const { res, door } = await grant({ body: { package_id: 'pkg_1' }, answer: { json: { success: true, data: { installed: true } } } });
        expect(res.payload).toEqual({ success: true, data: { installed: true } });
        expect((door as any).install).not.toHaveBeenCalled();
    });

    it('an environment with no install-local door answers 503 and copies nothing', async () => {
        const { res } = await grant({ door: null });
        expect(res.status).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(res.payload.error.message).toContain('Nothing was copied');
    });

    // ── [#31481, ruling A「两边审计」] a refusal after the grant leaves the environment's audit row ──

    /** The failure event this door hands for a grant it refuses itself. */
    const refusedGrant = (errorCode: string, status: number) => ({
        action: 'package_unmanaged_import',
        packageId: 'pkg_1',
        version: '2.0.0',
        environmentId: ENV,
        actor: 'user-1',
        outcome: 'failure',
        errorCode,
        status,
    });

    it('[#31481] the door is handed the grant beside the request: package, version, environment and installer', async () => {
        const { res, seen, auditEvents } = await grant();
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(seen.options).toEqual({ grant: { packageId: 'pkg_1', version: '2.0.0', environmentId: ENV, actor: 'user-1' } });
        // The copy's own events are the door's; this door writes none for a copy it handed over.
        expect(auditEvents).toEqual([]);
    });

    it('[#31481] a grant it cannot read hands the environment\'s audit slot one failure event (502), in either deployment', async () => {
        for (const singleEnvironment of [false, true]) {
            const { res, auditEvents } = await grant({
                singleEnvironment,
                answer: { json: { success: true, data: { install_mode: 'unmanaged', version: '2.0.0' } } },
            });
            expect(res.status).toBe(502);
            expect(auditEvents).toEqual([refusedGrant('PLUGIN_INSTALL_FAILED', 502)]);
        }
    });

    it('[#31481] no install-local door hands the environment\'s audit slot one failure event (503)', async () => {
        const { res, auditEvents } = await grant({ door: null });
        expect(res.status).toBe(503);
        expect(auditEvents).toEqual([refusedGrant('SERVICE_UNAVAILABLE', 503)]);
    });

    it('[#31481] a door refusal is the door\'s to audit: this door hands no second event', async () => {
        const door = { install: vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'nope' } }), { status: 403 })) };
        const { res, auditEvents } = await grant({ door });
        expect(res.status).toBe(403);
        expect(auditEvents).toEqual([]);
    });

    it('[#31481] no grant, no event: a control-plane refusal and a managed install hand none', async () => {
        const refused = await grant({ answer: { status: 403, json: { success: false, error: { code: 'FORBIDDEN', message: 'not entitled' } } } });
        expect(refused.auditEvents).toEqual([]);
        const managed = await grant({ body: { package_id: 'pkg_1' }, answer: { json: { success: true, data: { installed: true } } } });
        expect(managed.auditEvents).toEqual([]);
    });

    it('[#31481] an audit slot that throws changes no answer, and is logged at error', async () => {
        const { res, logger } = await grant({ door: null, auditThrows: true });
        expect(res.status).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        const errors = (logger.error as any).mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
        expect(errors).toContain('package_unmanaged_import');
        expect(errors).toContain('ledger offline');
    });
});

describe('[#32083] GET /install-namespace — the control plane\'s default namespace, read same-origin', () => {
    const ENV = 'env-123';
    const ROUTE = 'GET /api/v1/cloud-connection/install-namespace';
    const URL_BASE = 'https://t1.example.com/api/v1/cloud-connection/install-namespace';
    const services = (userId: string | undefined, environmentId: string | null) => ({
        'env-registry': { resolveByHostname: async () => (environmentId ? { environmentId } : null) },
        'kernel-manager': { getOrCreate: async () => ({ getServiceAsync: async () => sessionAuth(userId) }) },
    });

    async function mount(opts: { userId?: string; environmentId?: string | null; apiKey?: string; answer?: () => Promise<Response> } = {}) {
        const rawApp = makeRawApp();
        const { ctx, fireKernelReady } = makeCtx({ rawApp, services: services(opts.userId, opts.environmentId === undefined ? ENV : opts.environmentId) });
        const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => (opts.answer
            ? opts.answer()
            : new Response(JSON.stringify({ success: true, data: { target_namespace: 'baihebiz' } }), { status: 200 })));
        vi.stubGlobal('fetch', fetchSpy);
        await new CloudConnectionPlugin({ controlPlaneUrl: 'http://cloud.test', controlPlaneApiKey: opts.apiKey ?? 'svc-key' }).start(ctx as any);
        await fireKernelReady();
        const drive = (query: string) => rawApp.routes.get(ROUTE)!(makeC(`${URL_BASE}${query}`));
        return { drive, fetchSpy, logger: ctx.logger };
    }

    // ── refusal pins: status + nested code, and the control plane never asked ──

    it('refuses a query parameter outside the closed set (the /installation alias, a caller-named environment, a typo)', async () => {
        for (const query of ['?packageId=pkg_1', '?package_id=pkg_1&environment_id=env-other', '?package_id=pkg_1&pkg=x']) {
            const { drive, fetchSpy } = await mount({ userId: 'user-1' });
            const res = await drive(query);
            expect(res.status, query).toBe(400);
            expect(res.payload.success, query).toBe(false);
            expect(res.payload.error.code, query).toBe('VALIDATION_ERROR');
            expect(fetchSpy, query).not.toHaveBeenCalled();
        }
    });

    it('refuses package_id supplied twice rather than choosing one', async () => {
        const { drive, fetchSpy } = await mount({ userId: 'user-1' });
        const res = await drive('?package_id=pkg_1&package_id=pkg_2');
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('refuses a caller with no session 401 UNAUTHENTICATED', async () => {
        const { drive, fetchSpy } = await mount({ userId: undefined });
        const res = await drive('?package_id=pkg_1');
        expect(res.status).toBe(401);
        expect(res.payload.error.code).toBe('UNAUTHENTICATED');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('refuses a host that resolves to no environment 404 ENVIRONMENT_NOT_FOUND', async () => {
        const { drive, fetchSpy } = await mount({ userId: 'user-1', environmentId: null });
        const res = await drive('?package_id=pkg_1');
        expect(res.status).toBe(404);
        expect(res.payload.error.code).toBe('ENVIRONMENT_NOT_FOUND');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('refuses a missing or blank package_id 400 INVALID_REQUEST', async () => {
        for (const query of ['', '?package_id=', '?package_id=%20']) {
            const { drive, fetchSpy } = await mount({ userId: 'user-1' });
            const res = await drive(query);
            expect(res.status, query).toBe(400);
            expect(res.payload.error.code, query).toBe('INVALID_REQUEST');
            expect(fetchSpy, query).not.toHaveBeenCalled();
        }
    });

    it('refuses on an unbound runtime 503 CLOUD_UNCONFIGURED: no default, never a guessed one', async () => {
        const { drive, fetchSpy } = await mount({ userId: 'user-1', apiKey: '' });
        const res = await drive('?package_id=pkg_1');
        expect(res.status).toBe(503);
        expect(res.payload.success).toBe(false);
        expect(res.payload.error.code).toBe('CLOUD_UNCONFIGURED');
        expect(res.payload.data).toBeUndefined();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('answers an unreachable control plane 502 EXTERNAL_SERVICE_ERROR, carrying no namespace', async () => {
        const { drive, fetchSpy } = await mount({ userId: 'user-1', answer: async () => { throw new Error('ECONNREFUSED'); } });
        const res = await drive('?package_id=pkg_1');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(res.status).toBe(502);
        expect(res.payload.error.code).toBe('EXTERNAL_SERVICE_ERROR');
        expect(res.payload.data).toBeUndefined();
    });

    // ── preservation pins: what the control plane received, and its answer unchanged ──

    it('asks the control plane for this host\'s environment with the service credential, and relays its answer unchanged', async () => {
        // The control plane's real answer shape: the namespace is `data.target_namespace`.
        const answer = {
            success: true,
            data: {
                package_id: 'pkg/1',
                environment_id: ENV,
                package_version_id: 'pv_1',
                app_code: 'biz',
                customer_code: 'baihe',
                customer_code_fixed: false,
                target_namespace: 'baihebiz',
            },
        };
        const { drive, fetchSpy } = await mount({
            userId: 'user-1',
            answer: async () => new Response(JSON.stringify(answer), { status: 200 }),
        });
        const res = await drive('?package_id=pkg%2F1');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [url, init] = fetchSpy.mock.calls[0]!;
        expect(url).toBe(`http://cloud.test/api/v1/cloud/packages/pkg%2F1/install-namespace?environment_id=${ENV}`);
        expect((init as any).headers.Authorization).toBe('Bearer svc-key');
        expect(res.status).toBe(200);
        expect(res.payload).toEqual(answer);
    });

    it('relays a control-plane refusal with its own status and body', async () => {
        const refusal = { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'No package pkg_gone.' } };
        const { drive } = await mount({
            userId: 'user-1',
            answer: async () => new Response(JSON.stringify(refusal), { status: 404 }),
        });
        const res = await drive('?package_id=pkg_gone');
        expect(res.status).toBe(404);
        expect(res.payload).toEqual(refusal);
    });
});
