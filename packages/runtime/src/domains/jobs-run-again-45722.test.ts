// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /jobs/run-again` (#45722): who may run a failed job again, what the
 * body names, and what each answer of the job service becomes. Through
 * `dispatch()`, so the route is the registered one.
 */

import { describe, expect, it, vi } from 'vitest';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { ROUTE_LEDGER } from '../route-ledger.js';
import { HttpDispatcher } from '../http-dispatcher.js';
import { deferRequestBody } from '../deferred-request-body.js';
import { handleJobsRunAgainRequest } from './jobs.js';

const ROUTE = '/jobs/run-again';
const RUN = { run: 'run_1' };

function rig(answer: unknown = { started: true, job: 'nightly', runId: 'run_2' }, over: { job?: unknown } = {}) {
    const runAgain = vi.fn(async (_target: unknown) => {
        if (answer instanceof Error) throw answer;
        return answer;
    });
    const audit = vi.fn(async (_event: any) => {});
    const services: Record<string, unknown> = {
        job: 'job' in over ? over.job : { schedule: vi.fn(), cancel: vi.fn(), trigger: vi.fn(), runAgain },
        audit: { recordActionInvocation: audit },
    };
    const looked: string[] = [];
    const resolve = (name: string) => { looked.push(name); return services[name] ?? null; };
    const kernel: any = {
        getState: () => 'running', getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve },
    };
    const dispatcher = new HttpDispatcher(kernel, undefined, { enforceProjectMembership: false });
    const deps = (dispatcher as any).domainDeps;
    deps.logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const press = async (body: unknown = RUN, context: any = admin(), query: unknown = {}) => {
        looked.length = 0;
        const { response } = await handleJobsRunAgainRequest(deps, body, query, context);
        return response as { status: number; body: any };
    };
    return { dispatcher, press, runAgain, audit, looked };
}

const admin = (ec: Record<string, unknown> = {}, credential: string | null = 'session', language = 'en') => ({
    request: { headers: { 'accept-language': language } },
    ...(credential ? { admission: { credential } } : {}),
    executionContext: { userId: 'u_admin', systemPermissions: ['manage_platform_settings'], ...ec },
});

describe('POST /jobs/run-again (#45722)', () => {
    it('is the registered route, for POST alone, and refuses an anonymous request before it looks anything up', async () => {
        const { dispatcher, looked } = rig();
        const anonymous = await dispatcher.dispatch('POST', ROUTE, RUN, {}, { request: {} } as any);
        expect(anonymous.response).toMatchObject({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } });
        expect(looked).not.toContain('job');
        for (const [method, path] of [['GET', ROUTE], ['POST', `${ROUTE}/x`], ['POST', '/jobs']] as const) {
            const other = await dispatcher.dispatch(method, path, RUN, {}, { request: {} } as any);
            expect(other.response?.status ?? 404).toBe(404);
        }
        expect(ROUTE_LEDGER.filter((row) => row.route === `POST ${ROUTE}`)).toHaveLength(1);
    });

    it('answers 202 with the new run, and records who pressed', async () => {
        const { press, runAgain, audit } = rig();
        expect(await press()).toMatchObject({ status: 202, body: { success: true, data: { job: 'nightly', runId: 'run_2' } } });
        expect(runAgain.mock.calls).toEqual([[{ runId: 'run_1' }]]);
        expect(audit).toHaveBeenCalledTimes(1);
        expect(audit.mock.calls[0]![0]).toMatchObject({
            context: { userId: 'u_admin' },
            actionName: 'run_again', objectName: 'sys_job_run', recordId: 'run_1', job: { name: 'nightly', runId: 'run_2' }, outcome: 'succeeded',
        });
        // `runId` is the paused flow run of a `resume_run`, never a job's run.
        expect(audit.mock.calls[0]![0]).not.toHaveProperty('runId');
        // `surface` names an action door, and this is none.
        expect(audit.mock.calls[0]![0].context.surface).toBeUndefined();
        await press({ job: 'nightly' });
        expect(runAgain.mock.calls[1]).toEqual([{ job: 'nightly' }]);
        expect(audit.mock.calls[1]![0]).toMatchObject({ objectName: 'sys_job', outcome: 'succeeded' });
    });

    it('records the job of a refused press too, and no run', async () => {
        const { press, audit } = rig({ started: false, reason: 'last_run_succeeded', job: 'nightly' });
        await press();
        expect(audit.mock.calls[0]![0]).toMatchObject({ outcome: 'failed', status: 409, job: { name: 'nightly' } });
        expect(audit.mock.calls[0]![0].job).toEqual({ name: 'nightly' });
    });

    it('writes nothing of the request into the audit row when no such job or run was found', async () => {
        const { press, audit } = rig({ started: false, reason: 'not_found' });
        const text = 'x'.repeat(5000);
        await press({ job: text });
        await press({ run: text });
        expect(audit.mock.calls.map(([event]) => [event.objectName, event.outcome, event.recordId, event.job])).toEqual([
            ['sys_job', 'failed', undefined, undefined], ['sys_job_run', 'failed', undefined, undefined],
        ]);
        expect(JSON.stringify(audit.mock.calls)).not.toContain(text);
    });

    it.each([
        ['a member', admin({ systemPermissions: ['setup.access', 'setup.write'] })],
        ['a caller with no capability on record', admin({ systemPermissions: undefined })],
        ['an API key', admin({}, 'api_key')],
        ['an OAuth token', admin({}, 'oauth')],
        ['a request whose credential nobody recorded', admin({}, null)],
        ['an agent acting for the administrator', admin({ onBehalfOf: { userId: 'u_admin' } })],
        ['an AI service account', admin({ principalKind: 'agent' })],
    ])('refuses %s with 403, and never asks the job service', async (_who, context) => {
        const { press, runAgain, looked, audit } = rig();
        // Ahead of the body too: a caller without the right learns nothing from it.
        for (const body of [RUN, {}]) expect(await press(body, context)).toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
        expect(runAgain).not.toHaveBeenCalled();
        expect(looked).not.toContain('job');
        expect(audit).not.toHaveBeenCalled();
    });

    it('reads the body only once the caller is admitted', async () => {
        let reads = 0;
        const body = () => deferRequestBody({ get body() { reads += 1; return RUN; } });
        const { press } = rig();
        expect((await press(body(), admin({ systemPermissions: [] }))).status).toBe(403);
        expect((await press(body(), { request: {} })).status).toBe(401);
        expect(reads).toBe(0);
        expect((await press(body())).status).toBe(202);
        expect(reads).toBeGreaterThan(0);
    });

    it.each([
        [undefined], [null], [[]], ['nightly'], [{}], [{ job: '' }], [{ run: 7 }], [{ name: 'nightly' }],
        [{ job: 'nightly', run: 'run_1' }], [{ job: 'nightly', force: true }],
    ])('refuses the body %j', async (body) => {
        const { press, runAgain } = rig();
        expect(await press(body === undefined ? null : body)).toMatchObject({ status: 400, body: { error: { code: 'VALIDATION_FAILED' } } });
        expect(runAgain).not.toHaveBeenCalled();
    });

    it('refuses a query parameter: `force` is not read from there either', async () => {
        const { press, runAgain } = rig();
        expect(await press(RUN, admin(), { force: 'true' })).toMatchObject({ status: 400, body: { error: { code: 'VALIDATION_ERROR' } } });
        expect(runAgain).not.toHaveBeenCalled();
    });

    it.each([
        ['not_found', 404], ['inactive', 409], ['not_loaded', 409], ['running', 409], ['last_run_succeeded', 409],
        ['never_run', 409], ['newer_run', 409], ['already_delivered', 409], ['unavailable', 503],
    ])('says %s with %i, in the language of the reader', async (reason, status) => {
        const newestRun = { id: 'run_9', startedAt: '2026-12-25T10:00:00.000Z' };
        const { press, audit } = rig({ started: false, reason, job: 'nightly', ...(reason === 'newer_run' ? { newestRun } : {}) });
        for (const language of ['en', 'zh-CN', 'ja-JP', 'es-ES']) {
            const answer = await press(RUN, admin({ timezone: 'Asia/Shanghai' }, 'session', language));
            expect(answer.status).toBe(status);
            expect(answer.body.error.details).toMatchObject({ reason, job: 'nightly' });
            const sentence = BUILTIN_OPERATION_MESSAGES[language]![`job_run_again_${reason}`]!;
            expect(answer.body.error.userMessage).toBe(
                sentence.replaceAll('{{job}}', 'nightly').replaceAll('{{startedAt}}', '2026-12-25 18:00 (Asia/Shanghai)'),
            );
            if (reason === 'newer_run') expect(answer.body.error.details.newestRun).toEqual(newestRun);
        }
        expect(audit.mock.calls[0]![0]).toMatchObject({ outcome: 'failed', status });
    });

    it('a reason it does not know yet is a plain refusal', async () => {
        const { press } = rig({ started: false, reason: 'on_holiday', job: 'nightly' });
        const answer = await press();
        expect(answer).toMatchObject({ status: 409, body: { error: { details: { reason: 'on_holiday' } } } });
        expect(answer.body.error.userMessage).toBeUndefined();
    });

    it.each([
        ['no job service', { job: undefined }, undefined],
        ['one without the member', { job: { trigger: vi.fn() } }, undefined],
        ['one whose timer cannot keep a run to itself', {}, { started: false, reason: 'unsupported', job: 'nightly' }],
    ])('answers 501 for %s', async (_what, over, result) => {
        const { press } = rig(result, over);
        const answer = await press(RUN, admin({}, 'session', 'zh-CN'));
        expect(answer).toMatchObject({ status: 501, body: { error: { code: 'NOT_IMPLEMENTED' } } });
        expect(answer.body.error.message).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN']!.job_run_again_unsupported);
    });

    it('a job service that throws is a 500 that says nothing of why', async () => {
        const { press } = rig(new Error('password=hunter2'));
        const answer = await press();
        expect(answer.status).toBe(500);
        expect(JSON.stringify(answer.body)).not.toContain('hunter2');
    });
});
