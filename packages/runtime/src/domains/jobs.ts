// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/jobs` domain — `POST /jobs/run-again`: run a background job once more
 * because its last run failed (#45722). It is the door of the "Run Again"
 * button on a job run and on a job in Setup.
 *
 * ## Who may
 *
 * A signed-in person who holds `manage_platform_settings`, the capability of
 * `sys_job` and `sys_job_run`: a job is the deployment's and names no
 * organization. Never an API key, an OAuth token or an agent, which act for
 * somebody; a request whose credential was not recorded is refused too. The
 * anonymous decision is the first statement, and nothing is looked up before
 * both are made.
 *
 * ## What it does not do
 *
 * It starts nothing but a job whose last run failed, and hands the job no
 * input: whether and how a job runs again is `IJobService.runAgain`'s. It reads
 * no `force`, so a member it does not know is refused by name rather than
 * dropped.
 *
 * ## What it answers
 *
 * `202 { job, runId }` as soon as the run is on record: a job can take hours,
 * so nobody waits for it here. Every refusal is an error, its `reason` in
 * `error.details` and its sentence in the reader's language in
 * `error.userMessage`. The button also stands on a run that is not its job's
 * newest one, so that refusal names the newest run, in the sentence and in
 * `details.newestRun`.
 */

import { ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, operationUserMessage, shouldDenyAnonymous } from '@objectstack/core';
import type { IJobService, JobRunAgainRefusal, JobRunAgainResult, JobRunAgainTarget } from '@objectstack/spec/contracts';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { INTERNAL_ERROR_MESSAGE } from '@objectstack/types';
import { API_FORWARD_MARK_HEADER } from '../action-execution.js';
import { actionInvocationForwardedFrom, recordActionInvocation } from '../action-invocation-audit.js';
import { readDispatchedBody } from '../deferred-request-body.js';
import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import type { HttpDispatcherResult, HttpProtocolContext } from '../http-dispatcher.js';
import { VALIDATION_FAILED_STATUS, validationFailure } from '../validation-failure.js';
import { catalogNotImplemented, readDoorSlot, requestLocaleOf } from './own-door-bridge.js';

/** The one path this domain claims. */
export const JOBS_RUN_AGAIN_ROUTE = '/jobs/run-again';

/** The capability `sys_job` and `sys_job_run` require. */
const JOB_ADMIN_CAPABILITY = 'manage_platform_settings';

/** The audited action: the name both objects declare the button under. */
const ACTION_NAME = 'run_again';

export function createJobsRunAgainDomain(deps: DomainHandlerDeps): DomainRoute {
    return {
        prefix: JOBS_RUN_AGAIN_ROUTE,
        match: 'exact',
        methods: ['POST'],
        handler: (req, context) => handleJobsRunAgainRequest(deps, req.body, req.query, context),
    };
}

/** A refusal's status and its developer sentence; the reader's is the catalog's `job_run_again_<reason>`. */
interface Refusal { readonly status: number; readonly code: string; readonly message: string }

const REFUSALS: Record<Exclude<JobRunAgainRefusal, 'unsupported'>, Refusal> = {
    not_found: { status: 404, code: 'RESOURCE_NOT_FOUND', message: 'No such background job, or no such job run.' },
    inactive: { status: 409, code: 'RESOURCE_CONFLICT', message: 'The job is switched off, or its package is.' },
    not_loaded: { status: 409, code: 'RESOURCE_CONFLICT', message: 'The job is on record as active, but this server has not loaded it.' },
    running: { status: 409, code: 'RESOURCE_CONFLICT', message: 'The job is running now, on this server or on another.' },
    last_run_succeeded: { status: 409, code: 'RESOURCE_CONFLICT', message: 'The last run of the job succeeded.' },
    never_run: { status: 409, code: 'RESOURCE_CONFLICT', message: 'The job has no finished run on record.' },
    newer_run: { status: 409, code: 'RESOURCE_CONFLICT', message: 'The named run is not the newest run of its job.' },
    already_delivered: { status: 409, code: 'RESOURCE_CONFLICT', message: 'The current window of the scheduled flow was already delivered.' },
    unavailable: { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'The lock or the run history did not answer, so nothing was started.' },
};

const refusalOf = (reason: JobRunAgainRefusal): Refusal | undefined =>
    (REFUSALS as Partial<Record<JobRunAgainRefusal, Refusal>>)[reason];

/** The body's one member: `{ job }`, a job's name, or `{ run }`, a job run's id. */
function targetOf(body: unknown): JobRunAgainTarget | undefined {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
    const entries = Object.entries(body);
    if (entries.length !== 1) return undefined;
    const [key, value] = entries[0]!;
    if (typeof value !== 'string' || value === '') return undefined;
    if (key === 'job') return { job: value };
    return key === 'run' ? { runId: value } : undefined;
}

export async function handleJobsRunAgainRequest(
    deps: DomainHandlerDeps,
    body: unknown,
    query: unknown,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    const ec = context?.executionContext;
    const userId = ec?.userId;
    if (shouldDenyAnonymous({ userId }) || !userId) {
        return { handled: true, response: deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }) };
    }
    const forbidden = (message: string): HttpDispatcherResult =>
        ({ handled: true, response: deps.error(message, 403, { code: 'PERMISSION_DENIED' }) });
    if (context.admission?.credential !== 'session' || ec?.onBehalfOf || ec?.principalKind === 'agent') {
        return forbidden(
            'Running a job again repeats its work, so an administrator does it from a signed-in session. '
            + 'An agent, an AI service account, an OAuth token or an API key cannot, whatever it holds.',
        );
    }
    if (!(ec?.systemPermissions ?? []).includes(JOB_ADMIN_CAPABILITY)) {
        return forbidden(`Running a job again needs the \`${JOB_ADMIN_CAPABILITY}\` capability.`);
    }

    const queryRefusal = unknownQueryParamRefusalMessage(query, []);
    if (queryRefusal !== undefined) return { handled: true, response: deps.error(queryRefusal, 400, { code: 'VALIDATION_ERROR' }) };
    // Read here and not earlier: a caller refused above never has its body read.
    const target = targetOf(readDispatchedBody(body));
    if (!target) {
        const message = 'The body is { "job": <a job\'s name> } or { "run": <a job run\'s id> }: exactly one, and nothing else.';
        const refusal = validationFailure(message, [{ field: '', code: 'invalid', message }]);
        return { handled: true, response: deps.errorFromThrown(refusal, VALIDATION_FAILED_STATUS) };
    }

    const jobs = (await readDoorSlot(deps, context, 'job')) as IJobService | undefined;
    if (typeof jobs?.runAgain !== 'function') return catalogNotImplemented(deps, context, 'job_run_again_unsupported');

    let result: JobRunAgainResult;
    try {
        result = await jobs.runAgain(target);
    } catch (err) {
        (deps.logger ?? console).error?.(
            `[jobs] the job service threw while serving ${JOBS_RUN_AGAIN_ROUTE}; the client was answered with a sanitised 500`,
            err instanceof Error ? err : new Error(String(err)),
        );
        return { handled: true, response: deps.error(INTERNAL_ERROR_MESSAGE, 500) };
    }
    if (!result.started && result.reason === 'unsupported') return catalogNotImplemented(deps, context, 'job_run_again_unsupported');
    const refusal = result.started
        ? undefined
        // A reason this door does not know yet has no sentence of its own.
        : refusalOf(result.reason) ?? { status: 409, code: 'RESOURCE_CONFLICT', message: `The job service started nothing (${result.reason}).` };

    // The run's own row says `replay`, not who asked for it; this one does. It
    // names the job as well: the run history is cleaned up long before the audit
    // log. Job and run are written only when the service found them: text that
    // the request alone vouches for stays out of the ledger.
    const { job } = result;
    await recordActionInvocation(deps, context, context.environmentId, {
        // No `surface`: that vocabulary names the action doors, and this is not one.
        context: ec,
        actionName: ACTION_NAME,
        objectName: 'job' in target ? 'sys_job' : 'sys_job_run',
        // A `sys_job` record id is not in the request; the outer row of a press has it.
        ...(job && 'runId' in target ? { recordId: target.runId } : {}),
        branch: 'api',
        outcome: result.started ? 'succeeded' : 'failed',
        ...(job ? { job: { name: job, ...(result.started && result.runId ? { runId: result.runId } : {}) } } : {}),
        ...(refusal ? { status: refusal.status, errorCode: refusal.code } : {}),
        forwardedFrom: actionInvocationForwardedFrom(context, API_FORWARD_MARK_HEADER),
    });

    if (result.started) {
        const answer = deps.success({ job: result.job, ...(result.runId ? { runId: result.runId } : {}) });
        return { handled: true, response: { ...answer, status: 202 } };
    }
    const { reason, newestRun } = result;
    const caller = { locale: requestLocaleOf(context) ?? ec?.locale, workspaceLocale: ec?.workspaceLocale };
    const params = { job: job ?? '', startedAt: newestRun ? inZone(newestRun.startedAt, ec?.timezone) : '' };
    return {
        handled: true,
        response: deps.error(
            refusal!.message,
            refusal!.status,
            { code: refusal!.code, reason, ...(job ? { job } : {}), ...(newestRun ? { newestRun } : {}) },
            refusalOf(reason) ? { userMessage: operationUserMessage(`job_run_again_${reason}`, caller, params) } : undefined,
        ),
    };
}

/** `2026-12-25 18:00 (Asia/Shanghai)`: one reading in every language, as the notice about a failing job writes it. */
function inZone(instant: string, timezone: string | undefined): string {
    const timeZone = timezone || 'UTC';
    const text = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(instant));
    return `${text} (${timeZone})`;
}
