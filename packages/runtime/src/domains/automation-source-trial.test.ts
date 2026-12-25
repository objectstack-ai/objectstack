// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153] `POST /automation/_source-trial`: who may test a connector source,
 * what the service is asked, and what a refusal says. What a test sends to the
 * source and reads out of its answer is pinned in
 * `@objectstack/service-automation` (`connector-source-trial.test.ts`).
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { ConnectorSourceTrialResponseSchema, type ConnectorSourceTrialReport } from '@objectstack/spec/api';
import { ROUTE_LEDGER } from '../route-ledger.js';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';

const PATH = '/_source-trial';
const ERP = 'com.acme.erp';
const BODY = { package: ERP, connector: 'erp_api', action: 'request', path: '/orders' };

const REPORT: ConnectorSourceTrialReport = {
    outcome: 'records', sourceStatus: 200, calls: 2, durationMs: 12,
    lists: [{ path: 'body.results', records: 1 }], recordsPath: 'body.results', records: 1,
    fields: [{ name: 'id', type: 'integer', filled: 1 }], fieldsLeftOut: 0, sample: [{ id: 1 }], keys: ['id'], changeTimes: [],
    paging: { state: 'proven', style: 'page', param: 'page' },
};

function makeDispatcher(over: { throws?: unknown; without?: boolean; posture?: string } = {}) {
    const trialConnectorSource = vi.fn(async (_request: unknown) => {
        if (over.throws) throw over.throws;
        return REPORT;
    });
    const services: Record<string, unknown> = {
        automation: { handlerReady: true, execute: vi.fn(), getFlow: vi.fn(), ...(over.without ? {} : { trialConnectorSource }) },
        ...(over.posture ? { tenancy: { posture: over.posture } } : {}),
    };
    const resolve = (name: string) => services[name];
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { dispatcher: new HttpDispatcher(kernel), trialConnectorSource };
}

const BOTH = ['manage_metadata', 'setup.write'];
const caller = (ec: Record<string, unknown> = {}, admission: unknown = { credential: 'session', authGate: undefined }) => ({
    request: {}, admission, executionContext: { userId: 'u_admin', tenantId: 'org_a', systemPermissions: BOTH, ...ec },
}) as any;

const post = (d: ReturnType<typeof makeDispatcher>, body: unknown = BODY, context = caller(), query?: unknown) =>
    d.dispatcher.handleAutomation(PATH, 'POST', body, context, query as never);

describe('POST /automation/_source-trial', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    it('answers 200 with the report, asked for the caller in their current organization', async () => {
        const d = makeDispatcher();
        const { response } = await post(d);
        expect(response?.status).toBe(200);
        expect(ConnectorSourceTrialResponseSchema.parse(response?.body).data).toEqual(REPORT);
        expect(d.trialConnectorSource).toHaveBeenCalledTimes(1);
        expect(d.trialConnectorSource).toHaveBeenCalledWith({
            connector: 'erp_api', action: 'request', path: '/orders',
            callerPackageId: ERP, organizationId: 'org_a', requestedBy: 'u_admin',
        });
    });

    it('`_env` names no package', async () => {
        const d = makeDispatcher();
        await post(d, { ...BODY, package: '_env' });
        expect(d.trialConnectorSource).toHaveBeenCalledWith(expect.objectContaining({ callerPackageId: null }));
    });

    it('hands on what the mapping would say', async () => {
        const d = makeDispatcher();
        const read = {
            path: { company: 7 }, query: { status: ['open', 'held'], limit: 50 }, recordsPath: 'body.results',
            paging: { style: 'cursor', param: 'after', nextPath: 'body.next' },
            watermark: { field: 'updated_at', param: 'since', from: '2026-01-02T00:00:00.000Z' },
        };
        expect((await post(d, { ...BODY, ...read })).response?.status).toBe(200);
        expect(d.trialConnectorSource).toHaveBeenCalledWith(expect.objectContaining(read));
    });

    it.each([
        ['a member with neither capability', { systemPermissions: [] }],
        ['a caller with no capability list', { systemPermissions: undefined }],
        ['someone who may only run a sync', { systemPermissions: ['setup.write'] }],
        ['someone who may only build one', { systemPermissions: ['manage_metadata'] }],
        ['a system context with neither', { isSystem: true, systemPermissions: [] }],
        ['an agent acting for an administrator', { onBehalfOf: { userId: 'u_admin' } }],
        ['an AI service account', { principalKind: 'agent' }],
        ['an administrator with no current organization', { tenantId: undefined }],
        ['an administrator\'s OAuth token', { oauthScopes: ['openid', 'actions:execute'] }],
        ['an administrator\'s API key', {}, { credential: 'api_key', authGate: undefined }],
        ['an administrator no recorded credential admitted', {}, null],
    ] as Array<[string, Record<string, unknown>, unknown?]>)('refuses %s 403, before the service and any body check', async (_who, ec, admission) => {
        const d = makeDispatcher();
        for (const body of [BODY, { nonsense: true }]) {
            const { response } = await post(d, body, caller(ec, admission));
            expect(response?.status).toBe(403);
            expect(response?.body).toMatchObject({ success: false, error: { code: 'PERMISSION_DENIED' } });
        }
        expect(d.trialConnectorSource).not.toHaveBeenCalled();
    });

    it.each([['setup.write', ['manage_metadata']], ['manage_metadata', ['setup.write']]])('names the capability that is missing: %s', async (missing, systemPermissions) => {
        const { response } = await post(makeDispatcher(), BODY, caller({ systemPermissions }));
        expect(JSON.stringify(response?.body)).toContain(`\`${missing}\``);
    });

    it('under a wall is the platform operator\'s, as saving the mapping is', async () => {
        const d = makeDispatcher({ posture: 'isolated' });
        const refused = (await post(d)).response;
        expect(refused?.status).toBe(403);
        expect(refused?.body).toMatchObject({ error: { code: 'PERMISSION_DENIED', message: expect.stringMatching(/^Only someone who may save a mapping may test its source\. /) } });
        expect(d.trialConnectorSource).not.toHaveBeenCalled();
        expect((await post(d, BODY, caller({ posture: 'PLATFORM_ADMIN' }))).response?.status).toBe(200);
    });

    it.each([
        ['a method', { ...BODY, method: 'POST' }],
        ['a header', { ...BODY, headers: { authorization: 'x' } }],
        ['a body', { ...BODY, body: {} }],
        ['an organization', { ...BODY, organization: 'org_b' }],
        ['a list as a path parameter', { ...BODY, path: { id: [1] } }],
        ['a paging style nobody serves', { ...BODY, paging: { style: 'link' } }],
        ['a change time that is no time', { ...BODY, watermark: { field: 'a', param: 'b', from: 'yesterday' } }],
        ['no package', { connector: 'erp_api', action: 'request' }],
        ['no body', undefined],
    ])('refuses a request with %s 400', async (_what, body) => {
        const d = makeDispatcher();
        // `undefined` would take the helper's default body.
        const { response } = await d.dispatcher.handleAutomation(PATH, 'POST', body, caller());
        expect(response?.status).toBe(400);
        expect(response?.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
        expect(d.trialConnectorSource).not.toHaveBeenCalled();
    });

    it('refuses a query parameter', async () => {
        const d = makeDispatcher();
        const { response } = await post(d, BODY, caller(), { dryRun: 'true' });
        expect(response?.status).toBe(400);
        expect(d.trialConnectorSource).not.toHaveBeenCalled();
    });

    it('hands a refusal\'s code, status and reason as data', async () => {
        const throws = Object.assign(new Error('Still waiting'), { name: 'SourceTrialError', code: 'RESOURCE_CONFLICT', status: 409, reason: 'trial_running' });
        const { response } = await post(makeDispatcher({ throws }));
        expect(response?.status).toBe(409);
        expect(response?.body).toMatchObject({ error: { code: 'RESOURCE_CONFLICT', message: 'Still waiting', details: { reason: 'trial_running' } } });
    });

    it('and nothing of an error that is none of its refusals', async () => {
        const { response } = await post(makeDispatcher({ throws: Object.assign(new Error('boom'), { reason: 'internal-reason' }) }));
        expect(response?.status).toBe(500);
        expect(JSON.stringify(response?.body)).not.toContain('internal-');
    });

    it('an engine without the member answers 501', async () => {
        expect((await post(makeDispatcher({ without: true }))).response?.status).toBe(501);
    });

    it('is the ledger\'s row', () => {
        expect(ROUTE_LEDGER.find((row) => row.route === `POST /automation${PATH}`)).toMatchObject({ client: 'automation.trialConnectorSource' });
    });
});
