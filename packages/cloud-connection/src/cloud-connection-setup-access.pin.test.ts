// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24148, ruling 乙 #25119] One rule for the Cloud Connection capability,
 * enforced at the routes behind its page — and `setup.access` alone no longer
 * passes it.
 *
 * The Console's Cloud Connection entry sits in Setup's Integrations group, whose
 * `requiredPermissions` is `['manage_platform_settings']`, and the entry declares
 * the same capability on itself (`CLOUD_CONNECTION_CAPABILITY`,
 * `cloud-connection-ui.ts`). These pins hold the routes to that rule, driven
 * through the routes `CloudConnectionPlugin` really mounts (`start()` +
 * `kernel:ready`), under both resolution modes and both connection shapes
 * (self-hosted, and platform-managed by the service key):
 *
 *  - `bind/start`, `bind/poll` and `unbind` refuse a signed-in caller who does
 *    not hold `manage_platform_settings` with `403 PERMISSION_DENIED` naming
 *    it, in the declared envelope, before any control-plane call and before the
 *    stored credential is touched — one case per door and per caller, so each
 *    door's check is held on its own. The callers refused are a member, and an
 *    ORGANIZATION ADMINISTRATOR holding the default `organization_admin`
 *    capabilities (`setup.access` among them, `manage_platform_settings` not):
 *    the caller #24148 admitted and ruling 乙 does not;
 *  - a caller who holds it is served exactly as before (the control), and on a
 *    platform-managed runtime passes the capability check to meet the managed
 *    `409` at every door instead (#25113; its own pins are
 *    `cloud-connection-platform-managed.pin.test.ts`);
 *  - `GET /status` answers every caller, and serves `bound`, `runtimeId` and
 *    `provider` alone unless the caller holds `manage_platform_settings` — the
 *    organization administrator included; a holder is served the connection
 *    record too (the control);
 *  - the capability the doors refuse on is the one the nav entry declares.
 *
 * What a caller holds is read through `resolveAuthzContext`, so the grants
 * below are real permission-set rows served through the engine's `find`, and
 * the set bodies come from the bound security catalog — never a stubbed
 * capability list, which would keep passing if the check read something else.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { currentCredentialUseClient, hashApiKey, isAuthzStoreUnavailableError } from '@objectstack/core';
import { ApiErrorSchema, BaseResponseSchema, envelopeViolations } from '@objectstack/spec/api';
import { CloudConnectionPlugin } from './cloud-connection-plugin.js';
import { CLOUD_CONNECTION_UI_BUNDLE } from './cloud-connection-ui.js';
import { ConnectionCredentialStore } from './connection-credential-store.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

const CC = '/api/v1/cloud-connection';
const ORIGIN = 'https://env.example.test';

/** The capability, spelled here rather than imported: a pin that read the constant it pins could not fail on its value. */
const CAPABILITY = 'manage_platform_settings';

/** Holds `manage_platform_settings` through the Default Organization's `admin_full_access` grant (the platform-admin shape: it applies with no active organization). */
const ADMIN = 'u_platform_admin';
/**
 * [#25119] The ORGANIZATION ADMINISTRATOR: a grant scoped to the organization its
 * session is active in, of a set carrying the default `organization_admin`
 * capabilities (`plugin-security`'s `default-permission-sets.ts`) — `setup.access`
 * among them, `manage_platform_settings` deliberately not. #24148 served it;
 * ruling 乙 refuses it.
 */
const ORG_ADMIN = 'u_org_admin';
/** Holds `manage_platform_settings` through a grant scoped to the organization its session is active in (the delegated-operator shape). */
const ORG_OPERATOR = 'u_org_operator';
/** Signed in, holds a permission set in the organization its session is active in, and the set carries neither capability. */
const MEMBER = 'u_member';
/** Holds `manage_platform_settings` (the platform-admin shape, as {@link ADMIN}), but the ADR-0069 policy holds the session. */
const HELD_ADMIN = 'u_held_admin';
/** Holds `manage_metadata` through a grant scoped to the organization its session is active in, and nothing else. */
const ORG_AUTHOR = 'u_org_author';

const ORG = 'org_a';
/** The Default Organization — the owner of the one `admin_full_access` grant that anchors platform standing. */
const DEFAULT_ORG = 'org_default';
const SESSIONS: Record<string, { activeOrganizationId?: string; authGate?: { code: string; message: string } }> = {
    [ADMIN]: {},
    [ORG_ADMIN]: { activeOrganizationId: ORG },
    [ORG_OPERATOR]: { activeOrganizationId: ORG },
    [MEMBER]: { activeOrganizationId: ORG },
    [HELD_ADMIN]: { authGate: { code: 'PASSWORD_EXPIRED', message: 'You must change your password before continuing.' } },
    [ORG_AUTHOR]: { activeOrganizationId: ORG },
};

/** A key whose OWNER holds `manage_platform_settings`, presented beside someone else's session. */
const ADMIN_KEY = 'osk_platform_admin_key_25119';

/** The callers the doors refuse for want of the capability: a member, and the organization administrator. */
const UNPERMITTED = [
    { user: MEMBER, label: 'a member' },
    { user: ORG_ADMIN, label: 'an organization administrator (setup.access without manage_platform_settings)' },
] as const;

function grantRows(): Record<string, any[]> {
    return {
        sys_user: Object.keys(SESSIONS).map((id) => ({ id, email: `${id}@example.test` })),
        sys_organization: [{ id: DEFAULT_ORG, slug: 'default' }, { id: ORG, slug: 'org-a' }],
        sys_member: [
            { id: 'mem_1', user_id: ORG_ADMIN, organization_id: ORG, role: 'admin' },
            { id: 'mem_2', user_id: ORG_OPERATOR, organization_id: ORG, role: 'member' },
            { id: 'mem_3', user_id: ORG_AUTHOR, organization_id: ORG, role: 'member' },
        ],
        sys_user_position: [],
        sys_position: [],
        sys_metadata_activation: [],
        sys_position_permission_set: [],
        sys_user_permission_set: [
            { id: 'ups_admin', user_id: ADMIN, permission_set_id: 'ps_full', permission_set: 'admin_full_access', organization_id: DEFAULT_ORG },
            { id: 'ups_org_admin', user_id: ORG_ADMIN, permission_set_id: 'ps_org_admin', permission_set: 'organization_admin', organization_id: ORG },
            { id: 'ups_org_operator', user_id: ORG_OPERATOR, permission_set_id: 'ps_operator', permission_set: 'platform_operator', organization_id: ORG },
            { id: 'ups_held', user_id: HELD_ADMIN, permission_set_id: 'ps_full', permission_set: 'admin_full_access', organization_id: DEFAULT_ORG },
            { id: 'ups_member', user_id: MEMBER, permission_set_id: 'ps_member', permission_set: 'member_basic', organization_id: ORG },
            { id: 'ups_org_author', user_id: ORG_AUTHOR, permission_set_id: 'ps_author', permission_set: 'metadata_author', organization_id: ORG },
        ],
        sys_permission_set: [
            { id: 'ps_full', name: 'admin_full_access', system_permissions: ['manage_metadata', 'studio.access', 'setup.access', CAPABILITY] },
            { id: 'ps_org_admin', name: 'organization_admin', system_permissions: ['manage_org_users', 'setup.access', 'setup.write', 'manage_mailboxes'] },
            { id: 'ps_operator', name: 'platform_operator', system_permissions: [CAPABILITY] },
            { id: 'ps_member', name: 'member_basic', system_permissions: ['export_data'] },
            { id: 'ps_author', name: 'metadata_author', system_permissions: ['manage_metadata'] },
        ],
        sys_api_key: [{ id: 'key_1', key: hashApiKey(ADMIN_KEY), user_id: ADMIN }],
    };
}

/** A better-auth session read keyed by the `x-test-user` header. */
function sessionAuth() {
    return {
        api: {
            getSession: async ({ headers }: { headers: Headers }) => {
                const uid = headers?.get?.('x-test-user');
                if (!uid || !(uid in SESSIONS)) return null;
                const { activeOrganizationId, authGate } = SESSIONS[uid];
                return {
                    user: { id: uid, ...(authGate ? { authGate } : {}) },
                    session: { id: `sess_${uid}`, ...(activeOrganizationId ? { activeOrganizationId } : {}) },
                };
            },
        },
    };
}

/**
 * A `find` over `rows` honouring the equality `where` the resolver reads with
 * (a grant row belongs to the user it names, never to every caller) and the
 * caller's `limit` — by presence, after the filter.
 */
function boundedFind(rows: Record<string, any[]>) {
    return async (object: string, options?: { where?: Record<string, unknown>; limit?: number }) => {
        const matched = (rows[object] ?? []).filter((row) =>
            Object.entries(options?.where ?? {}).every(([k, v]) => (v !== null && typeof v === 'object') || row[k] === v));
        return typeof options?.limit === 'number' ? matched.slice(0, options.limit) : matched;
    };
}

/** Every read fails as an unreachable store's does. */
const unreachableFind = async (): Promise<never> => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
};

/** The data engine the grants are read from. `outage` makes every read fail. */
function grantsEngine(opts: { outage?: boolean; stamps?: unknown[] } = {}) {
    const rows = grantRows();
    return bindCatalogFromTables({
        find: opts.outage ? unreachableFind : boundedFind(rows),
        // [#31898] The key's use stamp: what plugin-audit's hook reads, read here when asked.
        update: async () => {
            opts.stamps?.push(currentCredentialUseClient() ?? null);
            return undefined;
        },
    }, rows);
}

type Handler = (c: any) => Promise<any>;

function makeRawApp() {
    const routes = new Map<string, Handler>();
    return {
        routes,
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
    };
}

function makeC(
    path: string,
    opts: { user?: string; body?: unknown; apiKey?: string; client?: { headers?: Record<string, string>; remoteAddress?: string } } = {},
) {
    const url = `${ORIGIN}${path}`;
    const headers = new Headers(opts.client?.headers);
    if (opts.user) headers.set('x-test-user', opts.user);
    if (opts.apiKey) headers.set('x-api-key', opts.apiKey);
    return {
        req: {
            url,
            raw: new Request(url, { headers }),
            header: (n: string) => headers.get(n) ?? undefined,
            json: async () => opts.body ?? {},
            text: async () => JSON.stringify(opts.body ?? {}),
        },
        json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
        // [#31898] Where `@hono/node-server` puts the socket: the transport's peer.
        ...(opts.client?.remoteAddress ? { env: { incoming: { socket: { remoteAddress: opts.client.remoteAddress } } } } : {}),
    };
}

/** What the stand-in control plane answers `status` with: a bound connection and its record. */
const CONNECTION = { runtime_id: 'rt_1', organization_id: 'org_cloud_1', account_email: 'approver@example.test', name: 'Acme' };

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cc-setup-access-'));
    delete process.env.OS_ENVIRONMENT_ID;
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/**
 * `serviceKey` is the plugin's `controlPlaneApiKey`. The default, a key, is the
 * cloud-hosted (platform-managed) shape every case here has always run in;
 * `''` (no key, and `OS_CLOUD_API_KEY` not consulted) is the self-hosted shape,
 * whose credential is the stored device token — the one shape in which
 * `unbind` still disconnects (ruling 甲, #25097).
 */
async function mount(
    mode: 'single' | 'multi',
    opts: {
        outage?: boolean;
        serviceKey?: string;
        /** [#31898] The trust rule's answer, and where the key's use stamps land. */
        probe?: { establish: (transport: { headers?: Record<string, unknown>; remoteAddress?: string }) => string | undefined; stamps: unknown[] };
        /** The deployment's `tenancy` service, read where the grants are (the host single-environment, the environment's kernel multi-tenant). */
        tenancy?: { posture: string; isolationActive: boolean };
        /** No device token stored (with `serviceKey: ''`, a runtime with no control-plane credential at all). */
        noStoredToken?: boolean;
    } = {},
) {
    const rawApp = makeRawApp();
    const hooks = new Map<string, any>();
    const auth = { ...sessionAuth(), ...(opts.probe ? { resolveClientAddress: opts.probe.establish } : {}) };
    const objectql = grantsEngine({ outage: opts.outage, stamps: opts.probe?.stamps });
    const credentialPath = join(dir, 'cloud-connection.json');
    if (!opts.noStoredToken) new ConnectionCredentialStore(credentialPath).write({ runtimeToken: 'oscc_pin', runtimeId: 'rt_1', environmentId: 'env-1' });
    const envKernelServices: Record<string, unknown> = { auth, objectql, ...(opts.tenancy ? { tenancy: opts.tenancy } : {}) };
    const services: Record<string, unknown> = mode === 'single'
        ? { auth, objectql }
        : {
            'env-registry': { resolveByHostname: async () => ({ environmentId: 'env-1' }) },
            'kernel-manager': { getOrCreate: async () => ({ getServiceAsync: async (name: string) => envKernelServices[name] }) },
        };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            if (name in services) return services[name];
            throw new Error(`service ${name} not registered`);
        },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        ...(mode === 'single' && opts.tenancy
            ? { getKernel: () => ({ getServiceAsync: async (name: string) => (name === 'tenancy' ? opts.tenancy : undefined) }) }
            : {}),
    };
    const fetchCalls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        fetchCalls.push(String(url));
        const path = new URL(String(url)).pathname;
        const body = path.endsWith('/device/code')
            ? { device_code: 'dc_1', user_code: 'ABCD-EFGH', verification_uri: 'http://cloud.test/device', interval: 5, expires_in: 600 }
            : path.endsWith('/device/token')
                ? { access_token: 'at_1' }
                : path.endsWith('/cloud-connection/bind')
                    ? { success: true, data: { runtime_token: 'oscc_new', runtime_id: 'rt_1', connection: CONNECTION } }
                    : path.endsWith('/cloud-connection/status')
                        ? { success: true, data: { bound: true, runtime_id: 'rt_1', connection: CONNECTION } }
                        : { success: true, data: {} };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    await new CloudConnectionPlugin({
        controlPlaneUrl: 'http://cloud.test',
        controlPlaneApiKey: 'serviceKey' in opts ? opts.serviceKey : 'svc-key',
        credentialPath,
        ...(mode === 'single' ? { singleEnvironment: true, environmentId: 'env-1' } : {}),
    }).start(ctx as any);
    await hooks.get('kernel:ready')?.();
    const drive = (route: string, path: string, c: Parameters<typeof makeC>[1] = {}) => rawApp.routes.get(route)!(makeC(path, c));
    return { drive, rawApp, fetchCalls, credentialPath };
}

/**
 * The refusal: status and code first (the case's identity), then the declared
 * ADR-0112 envelope, then the capability it names — `manage_platform_settings`,
 * and ⛔ not `setup.access`, which the refused organization administrator holds.
 */
function expectCapabilityRefusal(res: { status: number; payload: any }, label: string) {
    const shown = `${label}: ${JSON.stringify(res.payload)}`;
    expect(res.status, shown).toBe(403);
    expect(res.payload?.error?.code, shown).toBe('PERMISSION_DENIED');
    expect(BaseResponseSchema.safeParse(res.payload).success, shown).toBe(true);
    expect(envelopeViolations(res.payload), shown).toEqual([]);
    expect(ApiErrorSchema.safeParse(res.payload.error).success, shown).toBe(true);
    expect(res.payload?.error?.message, shown).toContain(`\`${CAPABILITY}\``);
    expect(res.payload?.error?.message, shown).not.toContain('`setup.access`');
}

/** The managed runtime's refusal, met by a caller who PASSED the capability check (#25113). */
function expectManagedRefusal(res: { status: number; payload: any }, label: string) {
    const shown = `${label}: ${JSON.stringify(res.payload)}`;
    expect(res.status, shown).toBe(409);
    expect(res.payload?.error?.code, shown).toBe('RESOURCE_CONFLICT');
}

const DOORS = {
    bindStart: { route: `POST ${CC}/bind/start`, path: `${CC}/bind/start`, body: {} },
    bindPoll: { route: `POST ${CC}/bind/poll`, path: `${CC}/bind/poll`, body: { device_code: 'dc_1' } },
    unbind: { route: `POST ${CC}/unbind`, path: `${CC}/unbind`, body: {} },
} as const;

const NARROWED_KEYS = ['bound', 'provider', 'runtimeId'];

describe('[#25119] one rule: the doors refuse on the capability the nav entry declares', () => {
    it('the nav entry declares manage_platform_settings, and nothing else, as its own requirement', () => {
        const items = CLOUD_CONNECTION_UI_BUNDLE.navigationContributions.flatMap((contribution) => contribution.items);
        const entry = items.find((item) => item.id === 'nav_cloud_connection');
        expect(entry, 'the bundle carries the entry').toBeDefined();
        expect(entry?.requiredPermissions).toEqual([CAPABILITY]);
    });
});

for (const mode of ['single', 'multi'] as const) {
    describe(`[#24148, #25119] the connection-changing doors refuse a caller without manage_platform_settings (${mode}-environment)`, () => {
        for (const shape of ['self-hosted', 'platform-managed'] as const) {
            for (const { user, label } of UNPERMITTED) {
                for (const [name, door] of Object.entries(DOORS)) {
                    it(`${door.route} refuses ${label}, before any control-plane call (${shape})`, async () => {
                        const { drive, fetchCalls, credentialPath } = await mount(mode, shape === 'self-hosted' ? { serviceKey: '' } : {});
                        expectCapabilityRefusal(await drive(door.route, door.path, { user, body: door.body }), `${name} as ${user}`);
                        expect(fetchCalls, `${name} reached the control plane`).toEqual([]);
                        expect(new ConnectionCredentialStore(credentialPath).read()?.runtimeToken, `${name} touched the stored credential`).toBe('oscc_pin');
                    });
                }
            }
        }

        it('CONTROL — a caller holding manage_platform_settings is served by all three doors as before (self-hosted)', async () => {
            const { drive, fetchCalls, credentialPath } = await mount(mode, { serviceKey: '' });
            const start = await drive(DOORS.bindStart.route, DOORS.bindStart.path, { user: ADMIN });
            expect(start.status, JSON.stringify(start.payload)).toBe(200);
            expect(start.payload.data.device_code).toBe('dc_1');

            const poll = await drive(DOORS.bindPoll.route, DOORS.bindPoll.path, { user: ADMIN, body: DOORS.bindPoll.body });
            expect(poll.status, JSON.stringify(poll.payload)).toBe(200);
            expect(poll.payload.success).toBe(true);
            expect(poll.payload.data.runtime_token, 'the runtime bearer reached the browser').toBeUndefined();
            expect(new ConnectionCredentialStore(credentialPath).read()?.runtimeToken).toBe('oscc_new');

            const beforeUnbind = fetchCalls.length;
            const unbind = await drive(DOORS.unbind.route, DOORS.unbind.path, { user: ADMIN });
            expect(unbind.status, JSON.stringify(unbind.payload)).toBe(200);
            expect(unbind.payload.data).toMatchObject({ revoked: true, cleared: true });
            expect(new ConnectionCredentialStore(credentialPath).read()?.runtimeToken).toBe('');
            expect(fetchCalls.length, 'unbind did not reach the control plane').toBeGreaterThan(beforeUnbind);
        });

        it('CONTROL — on a platform-managed runtime the holder passes the capability check and meets the managed 409 at every door', async () => {
            // #25113: past this file's 403 (the capability check passed), then
            // refused as the platform's connection, before any control-plane call.
            const { drive, fetchCalls, credentialPath } = await mount(mode);
            for (const [name, door] of Object.entries(DOORS)) {
                expectManagedRefusal(await drive(door.route, door.path, { user: ADMIN, body: door.body }), name);
            }
            expect(fetchCalls, 'a refused door reached the control plane').toEqual([]);
            expect(new ConnectionCredentialStore(credentialPath).read()?.runtimeToken).toBe('oscc_pin');
        });

        it('CONTROL — a grant scoped to the organization the session is active in counts', async () => {
            const { drive } = await mount(mode, { serviceKey: '' });
            const res = await drive(DOORS.bindStart.route, DOORS.bindStart.path, { user: ORG_OPERATOR });
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(res.payload.data.device_code).toBe('dc_1');
        });

        for (const { user, label } of UNPERMITTED) {
            it(`refuses ${label} even when the request also carries a key whose owner holds the capability`, async () => {
                const { drive, fetchCalls } = await mount(mode, { serviceKey: '' });
                expectCapabilityRefusal(
                    await drive(DOORS.bindStart.route, DOORS.bindStart.path, { user, apiKey: ADMIN_KEY }),
                    `bind/start as ${user} with a key beside the session`,
                );
                expect(fetchCalls).toEqual([]);
            });
        }

        it('a permission store that cannot be read is an outage, not a 403', async () => {
            const { rawApp, fetchCalls } = await mount(mode, { outage: true });
            const handler = rawApp.routes.get(DOORS.bindStart.route)!;
            const outcome = await handler(makeC(DOORS.bindStart.path, { user: ADMIN })).then(
                (res: any) => ({ answered: res }),
                (err: unknown) => ({ thrown: err }),
            );
            expect('thrown' in outcome && isAuthzStoreUnavailableError(outcome.thrown), JSON.stringify(outcome)).toBe(true);
            expect(fetchCalls).toEqual([]);
        });
    });

    describe(`[#24148, #25119] GET /status narrows what it serves to a caller without manage_platform_settings (${mode}-environment)`, () => {
        it('anonymous: answers 200 with exactly bound, runtimeId and provider — no connection', async () => {
            const { drive } = await mount(mode);
            const res = await drive(`GET ${CC}/status`, `${CC}/status`);
            expect(res.status).toBe(200);
            expect(res.payload.success).toBe(true);
            expect(Object.keys(res.payload.data).sort()).toEqual(NARROWED_KEYS);
            expect(res.payload.data).toEqual({ bound: true, runtimeId: 'rt_1', provider: 'objectstack-cloud' });
        });

        for (const { user, label } of UNPERMITTED) {
            it(`signed in as ${label}: the same narrowed answer`, async () => {
                const { drive } = await mount(mode);
                const res = await drive(`GET ${CC}/status`, `${CC}/status`, { user });
                expect(res.status).toBe(200);
                expect(res.payload.success).toBe(true);
                expect(res.payload.data).toEqual({ bound: true, runtimeId: 'rt_1', provider: 'objectstack-cloud' });
            });
        }

        it('a session the ADR-0069 policy holds is answered, narrowed, never refused', async () => {
            const { drive } = await mount(mode);
            const res = await drive(`GET ${CC}/status`, `${CC}/status`, { user: HELD_ADMIN });
            expect(res.status).toBe(200);
            expect(Object.keys(res.payload.data).sort()).toEqual(NARROWED_KEYS);
        });

        for (const { user, label } of UNPERMITTED) {
            it(`a key whose owner holds the capability lends nothing to ${label}`, async () => {
                const { drive } = await mount(mode);
                const res = await drive(`GET ${CC}/status`, `${CC}/status`, { user, apiKey: ADMIN_KEY });
                expect(res.status).toBe(200);
                expect(Object.keys(res.payload.data).sort()).toEqual(NARROWED_KEYS);
            });
        }

        it('a permission store that cannot be read withholds the details and still answers 200', async () => {
            const { drive } = await mount(mode, { outage: true });
            const res = await drive(`GET ${CC}/status`, `${CC}/status`, { user: ADMIN });
            expect(res.status).toBe(200);
            expect(Object.keys(res.payload.data).sort()).toEqual(NARROWED_KEYS);
        });

        for (const user of [ADMIN, ORG_OPERATOR]) {
            it(`CONTROL — a caller holding manage_platform_settings is served the connection record and the environment (${user})`, async () => {
                const { drive } = await mount(mode);
                const res = await drive(`GET ${CC}/status`, `${CC}/status`, { user });
                expect(res.status).toBe(200);
                expect(res.payload.data).toEqual({
                    environmentId: 'env-1',
                    runtimeId: 'rt_1',
                    bound: true,
                    provider: 'objectstack-cloud',
                    connection: CONNECTION,
                });
            });
        }
    });
}

/**
 * [#31898] The platform-settings check hands where the request came from to
 * the key's use stamp: the raw-app request's socket peer and the headers go to
 * the auth service's trust rule, and the address it establishes is what the
 * `credential_use` row records, with the user agent. The door reads no
 * forwarded header itself.
 */
describe('[#31898] the platform-settings check hands its client facts to the key\'s use stamp', () => {
    it('the stamp runs with the address the trust rule established from the peer, and the user agent', async () => {
        const handed: Array<{ headers?: Record<string, unknown>; remoteAddress?: string }> = [];
        const probe = {
            establish: (transport: { headers?: Record<string, unknown>; remoteAddress?: string }) => {
                handed.push(transport);
                return '203.0.113.7';
            },
            stamps: [] as unknown[],
        };
        const { drive } = await mount('single', { probe });
        const res = await drive(`GET ${CC}/status`, `${CC}/status`, {
            user: ADMIN,
            apiKey: ADMIN_KEY,
            client: { headers: { 'user-agent': 'ci-agent/3.1', 'x-forwarded-for': '198.51.100.9' }, remoteAddress: '10.0.0.5' },
        });
        expect(res.status).toBe(200);
        expect(handed).toHaveLength(1);
        expect(handed[0].remoteAddress).toBe('10.0.0.5');
        expect(handed[0].headers?.['x-forwarded-for'], 'handed over raw: the auth service decides whether it counts').toBe('198.51.100.9');
        expect(probe.stamps).toEqual([{ ipAddress: '203.0.113.7', userAgent: 'ci-agent/3.1' }]);
    });
});

/**
 * `POST /install` admits the callers the install-local doors admit for a
 * package install: a session that holds `manage_metadata`, read through the
 * shared resolver over the grant rows above, and under a walled tenancy
 * posture only the platform operator. A caller it refuses gets
 * `403 PERMISSION_DENIED` naming the capability, before the connection is
 * consulted, before the body is read (an empty body would be a `400`) and with
 * nothing sent to the control plane — under both resolution modes and both
 * credentials (the service key, and the stored device token).
 */
const INSTALL = { route: `POST ${CC}/install`, path: `${CC}/install`, body: { package_id: 'pkg_crm' } } as const;

/** The callers the install door refuses for want of `manage_metadata` — the platform-settings holder among them. */
const NOT_METADATA_MANAGERS = [
    ...UNPERMITTED,
    { user: ORG_OPERATOR, label: 'a manage_platform_settings holder without manage_metadata' },
] as const;

/** The control-plane calls the install door makes: the install action, and nothing else on a refusal. */
const installCalls = (fetchCalls: string[]) => fetchCalls.filter((url) => new URL(url).pathname.endsWith('/install_package'));

function expectInstallRefusal(res: { status: number; payload: any }, label: string, says: string) {
    const shown = `${label}: ${JSON.stringify(res.payload)}`;
    expect(res.status, shown).toBe(403);
    expect(res.payload?.error?.code, shown).toBe('PERMISSION_DENIED');
    expect(BaseResponseSchema.safeParse(res.payload).success, shown).toBe(true);
    expect(envelopeViolations(res.payload), shown).toEqual([]);
    expect(ApiErrorSchema.safeParse(res.payload.error).success, shown).toBe(true);
    expect(res.payload?.error?.message, shown).toContain(says);
}

const WALL = { posture: 'isolated', isolationActive: true } as const;

for (const mode of ['single', 'multi'] as const) {
    describe(`POST /install admits manage_metadata holders only (${mode}-environment)`, () => {
        for (const credential of ['service key', 'device token'] as const) {
            const shape = credential === 'device token' ? { serviceKey: '' } : {};
            for (const { user, label } of NOT_METADATA_MANAGERS) {
                it(`refuses ${label} with 403 and sends nothing to the control plane (${credential})`, async () => {
                    const { drive, fetchCalls } = await mount(mode, shape);
                    expectInstallRefusal(await drive(INSTALL.route, INSTALL.path, { user, body: INSTALL.body }), `install as ${user}`, '`manage_metadata`');
                    expect(fetchCalls, 'a refused install reached the control plane').toEqual([]);
                });

                it(`refuses ${label} before the body is read (${credential})`, async () => {
                    const { drive, fetchCalls } = await mount(mode, shape);
                    expectInstallRefusal(await drive(INSTALL.route, INSTALL.path, { user, body: {} }), `install as ${user}, no package_id`, '`manage_metadata`');
                    expect(fetchCalls).toEqual([]);
                });
            }

            for (const user of [ADMIN, ORG_AUTHOR]) {
                it(`CONTROL — a manage_metadata holder installs through the control plane (${user}, ${credential})`, async () => {
                    const { drive, fetchCalls } = await mount(mode, shape);
                    const res = await drive(INSTALL.route, INSTALL.path, { user, body: INSTALL.body });
                    expect(res.status, JSON.stringify(res.payload)).toBe(200);
                    expect(res.payload.success).toBe(true);
                    expect(installCalls(fetchCalls)).toEqual(['http://cloud.test/api/v1/actions/sys_package/install_package']);
                });
            }
        }

        it('refuses a caller without the capability before the connection is consulted (no credential at all)', async () => {
            const { drive, fetchCalls } = await mount(mode, { serviceKey: '', noStoredToken: true });
            expectInstallRefusal(await drive(INSTALL.route, INSTALL.path, { user: MEMBER, body: INSTALL.body }), 'install as a member, unconnected', '`manage_metadata`');
            expect(fetchCalls).toEqual([]);
        });

        it('CONTROL — with no credential at all, a holder is told the runtime is not connected', async () => {
            const { drive, fetchCalls } = await mount(mode, { serviceKey: '', noStoredToken: true });
            const res = await drive(INSTALL.route, INSTALL.path, { user: ADMIN, body: INSTALL.body });
            expect(res.status, JSON.stringify(res.payload)).toBe(503);
            expect(res.payload.error.code).toBe('CLOUD_UNCONFIGURED');
            expect(fetchCalls).toEqual([]);
        });

        for (const { user, label } of UNPERMITTED) {
            it(`refuses ${label} even when the request also carries a key whose owner holds the capability`, async () => {
                const { drive, fetchCalls } = await mount(mode);
                expectInstallRefusal(
                    await drive(INSTALL.route, INSTALL.path, { user, apiKey: ADMIN_KEY, body: INSTALL.body }),
                    `install as ${user} with a key beside the session`,
                    '`manage_metadata`',
                );
                expect(fetchCalls).toEqual([]);
            });
        }

        it('a permission store that cannot be read is an outage, not a 403, and nothing is sent', async () => {
            const { rawApp, fetchCalls } = await mount(mode, { outage: true });
            const outcome = await rawApp.routes.get(INSTALL.route)!(makeC(INSTALL.path, { user: ADMIN, body: INSTALL.body })).then(
                (res: any) => ({ answered: res }),
                (err: unknown) => ({ thrown: err }),
            );
            expect('thrown' in outcome && isAuthzStoreUnavailableError(outcome.thrown), JSON.stringify(outcome)).toBe(true);
            expect(fetchCalls).toEqual([]);
        });

        describe('under a walled tenancy posture', () => {
            for (const credential of ['service key', 'device token'] as const) {
                const shape = credential === 'device token' ? { serviceKey: '' } : {};
                it(`refuses an organization's manage_metadata holder as the install-local doors do, sending nothing (${credential})`, async () => {
                    const { drive, fetchCalls } = await mount(mode, { ...shape, tenancy: WALL });
                    expectInstallRefusal(
                        await drive(INSTALL.route, INSTALL.path, { user: ORG_AUTHOR, body: INSTALL.body }),
                        'install as an organization author under the wall',
                        'requires the platform operator',
                    );
                    expect(fetchCalls).toEqual([]);
                });

                it(`still refuses a caller without the capability on the capability (${credential})`, async () => {
                    const { drive, fetchCalls } = await mount(mode, { ...shape, tenancy: WALL });
                    expectInstallRefusal(await drive(INSTALL.route, INSTALL.path, { user: MEMBER, body: INSTALL.body }), 'install as a member under the wall', '`manage_metadata`');
                    expect(fetchCalls).toEqual([]);
                });

                it(`CONTROL — the platform operator installs (${credential})`, async () => {
                    const { drive, fetchCalls } = await mount(mode, { ...shape, tenancy: WALL });
                    const res = await drive(INSTALL.route, INSTALL.path, { user: ADMIN, body: INSTALL.body });
                    expect(res.status, JSON.stringify(res.payload)).toBe(200);
                    expect(installCalls(fetchCalls)).toHaveLength(1);
                });
            }
        });
    });
}
