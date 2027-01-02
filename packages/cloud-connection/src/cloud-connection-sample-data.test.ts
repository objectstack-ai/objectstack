// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48217] The two sample-data doors of a hosted environment: who is admitted,
 * what the environment's `sample-data-cleanup` service is asked, and what the
 * Console reads back. The service is a stub: its rule is the host's.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ErrorCode } from '@objectstack/spec/api';
import { CloudConnectionPlugin } from './cloud-connection-plugin.js';
import {
    SAMPLE_DATA_CLEANUP_SERVICE,
    type SampleDataCleanup, type SampleDataCount, type SampleDataPurge, type SampleDataRequest,
} from './cloud-connection-sample-data.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

type Handler = (c: any) => Promise<any>;

const PREFIX = '/api/v1/cloud-connection/installed';
const APP = 'com.acme.crm';
const ORG = 'org_acme';
const COUNT = `GET ${PREFIX}/:manifestId/sample-data`;
const PURGE = `POST ${PREFIX}/:manifestId/purge-sample-data`;

/** `operator` holds the platform grant; `author` holds `manage_metadata` in ORG; `member` holds nothing. */
const ROWS: Record<string, any[]> = {
    sys_organization: [{ id: 'org_default', slug: 'default' }, { id: ORG, slug: 'acme' }],
    sys_user: ['operator', 'author', 'member'].map((id) => ({ id, email: `${id}@acme.test` })),
    sys_member: ['operator', 'author', 'member'].map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })),
    sys_user_permission_set: [
        { id: 'u1', user_id: 'operator', permission_set_id: 'ps1', permission_set: 'admin_full_access', organization_id: 'org_default' },
        { id: 'u2', user_id: 'author', permission_set_id: 'ps2', permission_set: 'metadata_author', organization_id: ORG },
    ],
    sys_permission_set: [
        { id: 'ps1', name: 'admin_full_access', system_permissions: ['manage_metadata'] },
        { id: 'ps2', name: 'metadata_author', system_permissions: ['manage_metadata'] },
    ],
};

const stub = (answers: {
    count?: (request: SampleDataRequest) => SampleDataCount | null;
    purge?: (request: SampleDataRequest) => SampleDataPurge | null;
} = {}) => ({
    countAppSampleData: vi.fn(async (request: SampleDataRequest) => (answers.count ?? (() => ({ count: 12 })))(request)),
    purgeAppSampleData: vi.fn(async (request: SampleDataRequest) => (answers.purge ?? (() => ({ deleted: 12, errors: 0 })))(request)),
}) satisfies SampleDataCleanup;

afterEach(() => { vi.unstubAllGlobals(); });

async function mount(opts: {
    service?: unknown;
    serviceError?: Error;
    user?: string | null;
    organization?: string | null;
    posture?: 'single' | 'isolated';
    environment?: boolean;
    singleEnvironment?: boolean;
} = {}) {
    const routes = new Map<string, Handler>();
    const rawApp = { get: (p: string, h: Handler) => routes.set(`GET ${p}`, h), post: (p: string, h: Handler) => routes.set(`POST ${p}`, h) };
    const user = opts.user === undefined ? 'operator' : opts.user;
    const organization = opts.organization === undefined ? ORG : opts.organization;
    // `find` below answers a table whole, so the tables hold this caller's rows only.
    const rows = Object.fromEntries(Object.entries(ROWS).map(([object, all]) => [object, all.filter((row) => !row.user_id || row.user_id === user)]));
    const environment: Record<string, unknown> = {
        auth: {
            api: {
                getSession: async () => (user
                    ? { user: { id: user }, session: organization ? { activeOrganizationId: organization } : {} }
                    : null),
            },
        },
        objectql: bindCatalogFromTables({ find: async (object: string) => rows[object] ?? [] }, rows),
        tenancy: { posture: opts.posture ?? 'single', isolationActive: opts.posture === 'isolated' },
        ...(opts.service === undefined ? {} : { [SAMPLE_DATA_CLEANUP_SERVICE]: opts.service }),
    };
    const kernel = {
        getServiceAsync: async (name: string) => {
            if (name === SAMPLE_DATA_CLEANUP_SERVICE && opts.serviceError) throw opts.serviceError;
            if (name in environment) return environment[name];
            // The registry's own answer for a name nothing registered.
            return new ObjectKernel({ logger: { level: 'silent' } }).getServiceAsync(name);
        },
    };
    const host: Record<string, unknown> = {
        'http-server': { getRawApp: () => rawApp },
        ...(opts.singleEnvironment ? environment : {
            'env-registry': { resolveByHostname: async () => (opts.environment === false ? undefined : { environmentId: 'env-1' }) },
            'kernel-manager': { getOrCreate: async () => kernel },
        }),
    };
    const hooks = new Map<string, (...a: any[]) => any>();
    const ctx = {
        hook: (event: string, h: (...a: any[]) => any) => hooks.set(event, h),
        getService: (name: string) => {
            if (name in host) return host[name];
            throw new Error(`service ${name} not registered`);
        },
        ...(opts.singleEnvironment ? { getKernel: () => kernel } : {}),
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await new CloudConnectionPlugin({
        controlPlaneUrl: 'http://cloud.test',
        controlPlaneApiKey: 'svc-key',
        ...(opts.singleEnvironment ? { singleEnvironment: true, environmentId: 'env-1' } : {}),
    }).start(ctx as any);
    await hooks.get('kernel:ready')?.();
    const drive = async (route: string, query = '', app = APP) => {
        const url = `http://env.test${route.split(' ')[1].replace(':manifestId', encodeURIComponent(app))}${query}`;
        const res = await routes.get(route)!({
            req: { url, raw: new Request(url), json: async () => ({}), param: (name: string) => (name === 'manifestId' ? app : undefined) },
            json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
        });
        if (res.payload.success === false) {
            expect(ErrorCode.safeParse(res.payload.error.code).success, res.payload.error.code).toBe(true);
            expect(res.payload.error.message).toMatch(/\S/);
        }
        return res;
    };
    return { drive, fetchSpy, logger: ctx.logger };
}

describe('the numbers', () => {
    it('counts one app, and asks the control plane nothing', async () => {
        const service = stub();
        const { drive, fetchSpy } = await mount({ service });
        expect(await drive(COUNT)).toEqual({ status: 200, payload: { success: true, data: { manifestId: APP, count: 12 } } });
        expect(service.countAppSampleData).toHaveBeenCalledExactlyOnceWith({ manifestId: APP, userId: 'operator' });
        expect(service.purgeAppSampleData).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('sums what stays, and leaves out a reason that kept nothing', async () => {
        const { drive } = await mount({ service: stub({ count: () => ({ count: 9, kept: { holdingRecords: 2, needed: 1, unclear: 0, edited: 3 } }) }) });
        expect((await drive(COUNT)).payload.data).toEqual({ manifestId: APP, count: 9, kept: { count: 6, holdingRecords: 2, needed: 1, edited: 3 } });
    });

    it('a `kept` of nothing is no `kept`', async () => {
        const { drive } = await mount({ service: stub({ count: () => ({ count: 0, kept: { holdingRecords: 0, needed: 0 } }) }) });
        expect((await drive(COUNT)).payload.data).toEqual({ manifestId: APP, count: 0 });
    });

    it.each([
        ['all went', { deleted: 12, errors: 0 }, { withSampleData: false }],
        ['some failed', { deleted: 9, errors: 3 }, { withSampleData: true }],
        ['some were left on purpose', { deleted: 9, errors: 0, kept: { holdingRecords: 0, needed: 0, edited: 3 } },
            { kept: { count: 3, holdingRecords: 0, needed: 0, edited: 3 }, withSampleData: true }],
    ])('a purge: %s', async (_case, answer, more) => {
        const service = stub({ purge: () => answer });
        const { drive } = await mount({ service });
        expect(await drive(PURGE)).toEqual({
            status: 200,
            payload: { success: true, data: { manifestId: APP, deleted: answer.deleted, errors: answer.errors, ...more } },
        });
        expect(service.purgeAppSampleData).toHaveBeenCalledTimes(1);
        expect(service.countAppSampleData).not.toHaveBeenCalled();
    });

    it('reads the host\'s own service on a single environment', async () => {
        const { drive } = await mount({ service: stub(), singleEnvironment: true });
        expect((await drive(COUNT)).payload.data).toEqual({ manifestId: APP, count: 12 });
    });
});

describe('who is admitted: the install door\'s rule, and the active organization', () => {
    it.each([COUNT, PURGE])('%s refuses, and the service is not asked', async (route) => {
        const cases: [Parameters<typeof mount>[0], number, string][] = [
            [{ user: null }, 401, 'UNAUTHENTICATED'],
            [{ user: 'member' }, 403, 'PERMISSION_DENIED'],
            [{ posture: 'isolated', user: 'author' }, 403, 'PERMISSION_DENIED'],
            [{ posture: 'isolated', organization: null }, 403, 'PERMISSION_DENIED'],
            [{ environment: false }, 404, 'ENVIRONMENT_NOT_FOUND'],
        ];
        for (const [opts, status, code] of cases) {
            const service = stub();
            const { drive, fetchSpy } = await mount({ ...opts, service });
            const res = await drive(route);
            expect([res.status, res.payload.error?.code], JSON.stringify(opts)).toEqual([status, code]);
            expect(service.countAppSampleData).not.toHaveBeenCalled();
            expect(service.purgeAppSampleData).not.toHaveBeenCalled();
            expect(fetchSpy).not.toHaveBeenCalled();
        }
    });

    it('CONTROL: `manage_metadata` alone is enough where organizations are not separated', async () => {
        const { drive } = await mount({ service: stub(), user: 'author' });
        expect((await drive(PURGE)).status).toBe(200);
    });

    it('where organizations are separated, the service is told the caller\'s own', async () => {
        const service = stub();
        const { drive } = await mount({ service, posture: 'isolated' });
        expect((await drive(PURGE)).status).toBe(200);
        expect(service.purgeAppSampleData).toHaveBeenCalledExactlyOnceWith({ manifestId: APP, userId: 'operator', organizationId: ORG });
    });

    it('a query parameter is refused, not ignored', async () => {
        const service = stub();
        const { drive } = await mount({ service });
        const res = await drive(PURGE, '?manifestId=com.acme.other');
        expect([res.status, res.payload.error.code]).toEqual([400, 'VALIDATION_ERROR']);
        expect(service.purgeAppSampleData).not.toHaveBeenCalled();
    });
});

it('an address that names no app is refused, and the service is not asked', async () => {
    const service = stub();
    const { drive } = await mount({ service });
    for (const route of [COUNT, PURGE]) {
        const res = await drive(route, '', ' ');
        expect([res.status, res.payload.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    }
    expect(service.countAppSampleData).not.toHaveBeenCalled();
    expect(service.purgeAppSampleData).not.toHaveBeenCalled();
});

describe('an environment that cannot answer', () => {
    it('without the service, or with one from before the two methods, answers 404 and calls nothing on it', async () => {
        const older = { deleteSampleRows: vi.fn(), purge: vi.fn(), countAppSampleData: vi.fn() };
        for (const service of [undefined, older]) {
            const { drive } = await mount({ service });
            for (const route of [COUNT, PURGE]) {
                const res = await drive(route);
                expect([res.status, res.payload.error.code]).toEqual([404, 'RESOURCE_NOT_FOUND']);
            }
        }
        for (const method of Object.values(older)) expect(method).not.toHaveBeenCalled();
    });

    it('an app that is not installed here answers 404', async () => {
        const { drive } = await mount({ service: stub({ count: () => null, purge: () => null }) });
        for (const route of [COUNT, PURGE]) {
            const res = await drive(route);
            expect([res.status, res.payload.error.code]).toEqual([404, 'RESOURCE_NOT_FOUND']);
            expect(res.payload.error.message).toContain(APP);
        }
    });

    it('a service that is registered and could not be built answers 503', async () => {
        const { drive, logger } = await mount({ serviceError: new Error('store offline') });
        const res = await drive(PURGE);
        expect([res.status, res.payload.error.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('store offline'));
    });

    it('a refusal the service declares is passed on', async () => {
        const notReady = Object.assign(new Error('The environment is starting.'), { refusal: true, status: 503, code: 'SERVICE_UNAVAILABLE' });
        const { drive } = await mount({ service: stub({ purge: () => { throw notReady; } }) });
        expect(await drive(PURGE)).toEqual({
            status: 503,
            payload: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'The environment is starting.' } },
        });
    });

    it('a purge that broke off never says that nothing was deleted, and keeps the cause in the log', async () => {
        const { drive, logger } = await mount({ service: stub({ purge: () => { throw new Error('SQLITE_BUSY at row 7'); } }) });
        const res = await drive(PURGE);
        expect(res.status).toBe(500);
        expect(res.payload.error.message).toContain('may be deleted');
        expect(res.payload.error.message).not.toContain('SQLITE_BUSY');
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('SQLITE_BUSY at row 7'));
    });

    it('a refusal whose text reads like an internal one keeps its status and code, not the text', async () => {
        for (const [status, code] of [[409, 'RESOURCE_CONFLICT'], [503, 'SERVICE_UNAVAILABLE']] as const) {
            const leak = Object.assign(new Error('SQLITE_ERROR: no such table: crm_lead'), { refusal: true, status, code });
            const { drive } = await mount({ service: stub({ purge: () => { throw leak; } }) });
            const res = await drive(PURGE);
            expect([res.status, res.payload.error.code]).toEqual([status, code]);
            expect(res.payload.error.message).not.toContain('crm_lead');
        }
    });

    it.each([
        ['the engine\'s refusal of one row', { status: 403, code: 'PERMISSION_DENIED' }],
        ['a fault with a status', { status: 503, code: 'SERVICE_UNAVAILABLE' }],
        ['a refusal with a code nobody registered', { refusal: true, status: 409, code: 'MADE_UP_CODE' }],
        ['a refusal without a code', { refusal: true, status: 403 }],
        ['a refusal without a status', { refusal: true, code: 'PERMISSION_DENIED' }],
        ['a refusal with a status that is none', { refusal: true, status: 200, code: 'PERMISSION_DENIED' }],
    ])('%s is a purge that broke off', async (_case, marks) => {
        const { drive, logger } = await mount({ service: stub({ purge: () => { throw Object.assign(new Error('row 7 said no'), marks); } }) });
        const res = await drive(PURGE);
        expect([res.status, res.payload.error.code]).toEqual([500, 'INTERNAL_ERROR']);
        expect(res.payload.error.message).toContain('may be deleted');
        expect(res.payload.error.message).not.toContain('row 7');
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('row 7 said no'));
    });

    it('an answer that is not the one asked for is no answer, and only `null` says that the app is not there', async () => {
        for (const wrong of [undefined, 0, '', {}, { count: 3 }]) {
            const { drive } = await mount({ service: stub({ purge: () => wrong as unknown as SampleDataPurge }) });
            const res = await drive(PURGE);
            expect([res.status, res.payload.error?.code], JSON.stringify(wrong)).toEqual([500, 'INTERNAL_ERROR']);
        }
        const { drive } = await mount({ service: stub({ count: () => ({ deleted: 3, errors: 0 } as unknown as SampleDataCount) }) });
        expect((await drive(COUNT)).status).toBe(500);
    });

    it('numbers that are no whole numbers are no answer', async () => {
        const { drive } = await mount({
            service: stub({ count: () => ({ count: -1 }), purge: () => ({ deleted: 3 } as unknown as SampleDataPurge) }),
        });
        for (const route of [COUNT, PURGE]) expect((await drive(route)).status).toBe(500);
    });
});
