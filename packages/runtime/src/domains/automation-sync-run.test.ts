// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] `POST /automation/_sync-run`: who may start a pull job, which
 * job a request names, in which organization it runs, and what the answer says.
 * A refused request never reaches the pull. What a started pull does, and the
 * refusal of a second one, is pinned in `@objectstack/service-automation`.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { appAuthoredSystemContext, shippedByPackage, storedInEnvironment, type AppAutomationOwner } from '@objectstack/core';
import { RunPullJobResponseSchema } from '@objectstack/spec/api';
import { ROUTE_LEDGER } from '../route-ledger.js';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';

const PATH = '/_sync-run';
const ERP = 'com.acme.erp';
const BODY = { package: ERP, job: 'orders_hourly' };

const pull = (over: Record<string, unknown> = {}) => ({
    name: 'orders_hourly', label: 'Orders', schedule: { type: 'cron', expression: '0 * * * *' },
    pull: { mapping: 'orders_pull' }, _packageId: ERP, _diagnostics: { valid: true }, ...over,
});

interface Setup {
    jobs?: unknown[];
    throws?: unknown;
    without?: boolean;
    scheduledWork?: { enabled: boolean; reason?: string; hostDisabled?: true };
    defaultOrganization?: string;
    /** Whether the registry holds the package's job as shipped. */
    shipped?: boolean;
}

function makeDispatcher(over: Setup = {}) {
    const startConnectorSourcePull = vi.fn(async (_request: unknown) => {
        if (over.throws) throw over.throws;
        return { runId: 'sync_1' };
    });
    const services: Record<string, unknown> = {
        automation: {
            handlerReady: true, execute: vi.fn(), getFlow: vi.fn(), getFlowRuntimeStates: () => [],
            ...(over.without ? {} : { startConnectorSourcePull }),
            ...(over.scheduledWork ? { getScheduledWorkState: () => over.scheduledWork } : {}),
        },
        protocol: { getMetaItemsForExecution: async ({ type }: { type: string }) => ({ type, items: type === 'job' ? over.jobs ?? [pull()] : [] }) },
        objectql: {
            registry: { getArtifactItem: (type: string, name: string, id: string) => (over.shipped && type === 'job' && name === BODY.job && id === ERP ? {} : undefined) },
            systemWriteOrganization: async () => (over.defaultOrganization
                ? { kind: 'derived', organizationId: over.defaultOrganization } : { kind: 'none' }),
        },
    };
    const resolve = (name: string) => services[name];
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { dispatcher: new HttpDispatcher(kernel), startConnectorSourcePull };
}

const caller = (ec: Record<string, unknown> = {}, admission: unknown = { credential: 'session', authGate: undefined }) => ({
    request: {}, admission, executionContext: { userId: 'u_admin', tenantId: 'org_a', systemPermissions: ['setup.write'], ...ec },
}) as any;

/** The context a job runs as: what a pull started here writes is judged as the job's. */
const jobContext = (tenantId?: string, owner?: AppAutomationOwner) => appAuthoredSystemContext('job', tenantId ? { tenantId } : undefined, owner);

const post = (d: ReturnType<typeof makeDispatcher>, body: unknown = BODY, context = caller()) => d.dispatcher.handleAutomation(PATH, 'POST', body, context);

describe('POST /automation/_sync-run', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    it('answers 202 with the run, and starts the pull as the system in the job\'s organization', async () => {
        const d = makeDispatcher({ jobs: [pull({ organization: 'org_a' })], scheduledWork: { enabled: true } });
        const { response } = await post(d);
        expect(response?.status).toBe(202);
        const { data } = RunPullJobResponseSchema.parse(response?.body);
        expect(data).toMatchObject({ runId: 'sync_1', ...BODY, mapping: 'orders_pull', scheduled: true });
        expect(data.message).not.toContain('schedule');
        expect(d.startConnectorSourcePull).toHaveBeenCalledTimes(1);
        expect(d.startConnectorSourcePull).toHaveBeenCalledWith({
            mapping: 'orders_pull', context: jobContext('org_a'), trigger: 'manual', callerPackageId: ERP, requestedBy: 'u_admin',
        });
    });

    it('runs where nothing runs on a schedule, and says so', async () => {
        const d = makeDispatcher({ scheduledWork: { enabled: false, reason: 'off here' } });
        const { response } = await post(d);
        expect(response?.status).toBe(202);
        const { data } = RunPullJobResponseSchema.parse(response?.body);
        expect(data.scheduled).toBe(false);
        expect(data.message).toContain('Nothing runs on a schedule in this deployment');
    });

    it('takes a job of the environment, and names no package for its pull', async () => {
        const d = makeDispatcher({ jobs: [pull(), pull({ _packageId: undefined, pull: { mapping: 'env_pull' } })] });
        const { response } = await post(d, { ...BODY, package: '_env' });
        expect(response?.status).toBe(202);
        expect(d.startConnectorSourcePull).toHaveBeenCalledWith({ mapping: 'env_pull', context: jobContext(undefined, storedInEnvironment(null)), trigger: 'manual', requestedBy: 'u_admin' });
    });

    it.each([
        ['one the registry holds as the package\'s own', {}, true, shippedByPackage(ERP)],
        ['one stored here in the package', { _provenance: 'org' }, true, storedInEnvironment(ERP)],
        ['one nothing says who ships', {}, false, undefined],
    ])('starts the pull as its job\'s owner: %s', async (_what, over, shipped, owner) => {
        const d = makeDispatcher({ jobs: [pull({ organization: 'org_a', ...over })], shipped });
        expect((await post(d)).response?.status).toBe(202);
        expect(d.startConnectorSourcePull).toHaveBeenCalledWith(expect.objectContaining({ context: jobContext('org_a', owner) }));
    });

    it('of two packages\' jobs of one name, starts the one asked for', async () => {
        const d = makeDispatcher({ jobs: [pull({ _packageId: 'com.acme.crm', pull: { mapping: 'crm_pull' } }), pull()] });
        await post(d);
        expect(d.startConnectorSourcePull).toHaveBeenCalledWith(expect.objectContaining({ mapping: 'orders_pull', callerPackageId: ERP }));
    });

    it('runs a job that declares no organization in the one its rows are written into', async () => {
        const own = makeDispatcher({ defaultOrganization: 'org_a' });
        expect((await post(own)).response?.status).toBe(202);
        expect(own.startConnectorSourcePull).toHaveBeenCalledWith(expect.objectContaining({ context: jobContext('org_a') }));
        const other = makeDispatcher({ defaultOrganization: 'org_default' });
        expect((await post(other)).response?.status).toBe(403);
        expect(other.startConnectorSourcePull).not.toHaveBeenCalled();
    });

    it.each([
        ['a member without the capability', { systemPermissions: [] }],
        ['a caller with no capability list', { systemPermissions: undefined }],
        ['a system context without it', { isSystem: true, systemPermissions: [] }],
        ['a metadata manager', { systemPermissions: ['manage_metadata'] }],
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
        expect(d.startConnectorSourcePull).not.toHaveBeenCalled();
    });

    it.each([
        ['an organization', { ...BODY, organization: 'org_b' }],
        ['a mapping', { ...BODY, mapping: 'orders_pull' }],
        ['a full read', { ...BODY, full: true }],
        ['no package', { job: BODY.job }],
        ['no job', { package: ERP }],
        ['no body', undefined],
    ])('refuses a body with %s 400', async (_what, body) => {
        const d = makeDispatcher();
        // `undefined` would take the helper's default body.
        const { response } = await d.dispatcher.handleAutomation(PATH, 'POST', body, caller());
        expect(response?.status).toBe(400);
        expect(response?.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
        expect(d.startConnectorSourcePull).not.toHaveBeenCalled();
    });

    it.each([
        ['a job nobody serves', [], 404, 'RESOURCE_NOT_FOUND', 'switched on'],
        ['a job only another package holds', [pull({ _packageId: 'com.acme.crm' })], 404, 'RESOURCE_NOT_FOUND', ERP],
        ['a name its package declares twice', [pull(), pull()], 409, 'RESOURCE_CONFLICT', 'Give each job its own name'],
        ['a job that runs code', [pull({ pull: undefined, body: { language: 'js', source: '' } })], 400, 'VALIDATION_ERROR', 'Only a job that pulls data'],
        ['a job with a pull and code', [pull({ handler: 'h' })], 400, 'VALIDATION_ERROR', 'Only a job that pulls data'],
        ['a job that is switched off', [pull({ enabled: false })], 409, 'RESOURCE_CONFLICT', 'is switched off'],
        ['a job that is not valid', [pull({ schedule: { type: 'never' } })], 422, 'VALIDATION_ERROR', 'schedule'],
        ['a job of another organization', [pull({ organization: 'org_b' })], 403, 'PERMISSION_DENIED', 'another organization'],
    ] as Array<[string, unknown[], number, string, string]>)('refuses %s', async (_what, jobs, status, code, says) => {
        const d = makeDispatcher({ jobs });
        const { response } = await post(d);
        expect(response?.status).toBe(status);
        expect(response?.body).toMatchObject({ error: { code } });
        const said = JSON.stringify(response?.body);
        expect(said).toContain(says);
        expect(said).not.toContain('org_b');
        expect(d.startConnectorSourcePull).not.toHaveBeenCalled();
    });

    it('under isolated refuses a job that declares no organization, in the schedulers\' sentence', async () => {
        vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
        const d = makeDispatcher({ defaultOrganization: 'org_a' });
        const { response } = await post(d);
        expect(response?.status).toBe(422);
        expect(JSON.stringify(response?.body)).toContain('declares no `organization`');
        expect(d.startConnectorSourcePull).not.toHaveBeenCalled();
    });

    it('under isolated starts the caller\'s own', async () => {
        vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
        const own = makeDispatcher({ jobs: [pull({ organization: 'org_a' })] });
        expect((await post(own)).response?.status).toBe(202);
        expect(own.startConnectorSourcePull).toHaveBeenCalledWith(expect.objectContaining({ context: jobContext('org_a') }));
    });

    it.each([
        ['is switched off', { enabled: false }],
        ['runs code', { pull: undefined, body: { language: 'js', source: '' } }],
        ['is not valid', { schedule: { type: 'never' } }],
    ])('judges the organization first: another one\'s job that %s is refused as another one\'s, in the same words', async (_what, over) => {
        const refusal = async (more: object) => (await post(makeDispatcher({ jobs: [pull({ organization: 'org_b', ...more })] }))).response;
        expect(await refusal(over)).toEqual(await refusal({}));
        expect(await refusal(over)).toMatchObject({ status: 403, body: { error: { details: { reason: 'job_organization_other' } } } });
    });

    it('starts nothing where the host turned scheduled work off, and gives the host\'s reason', async () => {
        const reason = 'Syncs are not included in the Free plan.';
        const d = makeDispatcher({ scheduledWork: { enabled: false, reason, hostDisabled: true } });
        const { response } = await post(d);
        expect(response?.status).toBe(409);
        expect(response?.body).toMatchObject({ error: { code: 'RESOURCE_CONFLICT', message: expect.stringContaining(reason), details: { reason: 'sync_off_by_host' } } });
        expect(d.startConnectorSourcePull).not.toHaveBeenCalled();
    });

    it('answers the pull\'s own refusal unchanged', async () => {
        const d = makeDispatcher({ throws: Object.assign(new Error('A pull of it is running'), { code: 'RESOURCE_CONFLICT', status: 409 }) });
        const { response } = await post(d);
        expect(response?.status).toBe(409);
        expect(response?.body).toMatchObject({ error: { code: 'RESOURCE_CONFLICT', message: 'A pull of it is running' } });
    });

    it('hands a refusal\'s reason and the run in the way as data', async () => {
        const running = Object.assign(new Error('A pull of it is running'), { code: 'RESOURCE_CONFLICT', status: 409, name: 'ConnectorPullError', reason: 'pull_running', runId: 'sync_1' });
        expect((await post(makeDispatcher({ throws: running }))).response?.body)
            .toMatchObject({ error: { code: 'RESOURCE_CONFLICT', details: { reason: 'pull_running', runId: 'sync_1' } } });
        const off = (await post(makeDispatcher({ jobs: [pull({ enabled: false })] }))).response?.body as { error: { details: unknown } };
        expect(off.error.details).toEqual({ reason: 'job_disabled' });
    });

    it('and nothing of an error that is none of its refusals', async () => {
        const fault = Object.assign(new Error('boom'), { reason: 'internal-reason', runId: 'sync_1', details: { secret: 'internal-detail' } });
        const { response } = await post(makeDispatcher({ throws: fault }));
        expect(response?.status).toBe(500);
        expect(JSON.stringify(response?.body)).not.toMatch(/internal-|sync_1/);
    });

    it('two jobs of one name are named as the caller asked for them', async () => {
        const two = await post(makeDispatcher({ jobs: [pull(), pull()] }));
        expect(two.response?.status).toBe(409);
        expect(JSON.stringify(two.response?.body)).toContain('There is more than one job ');
    });

    it('an engine without the member answers 501', async () => {
        expect((await post(makeDispatcher({ without: true }))).response?.status).toBe(501);
    });

    it('is the ledger\'s row', () => {
        expect(ROUTE_LEDGER.find((row) => row.route === 'POST /automation/_sync-run')).toMatchObject({ client: 'automation.runPullJob' });
    });
});

describe('GET /automation/_status says whether anything runs on a schedule', () => {
    it.each([{ enabled: true }, { enabled: false, reason: 'off here' }, { enabled: false, reason: 'off by plan', hostDisabled: true as const }])('%o', async (scheduledWork) => {
        const { response } = await makeDispatcher({ scheduledWork }).dispatcher.handleAutomation('/_status', 'GET', undefined, caller());
        expect(response?.body).toMatchObject({ data: { flows: [], total: 0, scheduledWork } });
    });

    it('leaves it out where the engine cannot say', async () => {
        const { response } = await makeDispatcher().dispatcher.handleAutomation('/_status', 'GET', undefined, caller());
        expect((response?.body as { data: object }).data).toEqual({ flows: [], total: 0 });
    });
});
