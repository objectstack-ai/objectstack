// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] `POST /automation/_sync-run`: start one pull job now, in the
 * caller's current organization.
 *
 * Who may is the synced-data gate (`./automation-sync-gate.ts`). The body names
 * a job and nothing else: what is pulled, and for which organization, is the
 * job's own, and a job of another organization is refused. How a job is found
 * and judged is `../pull-job-start.ts`; how a pull goes is the automation
 * service's (`IAutomationService.startConnectorSourcePull`).
 */

import { RunPullJobRequestSchema } from '@objectstack/spec/api';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpDispatcherResult, HttpProtocolContext } from '../http-dispatcher.js';
import { startPullJob, type PullJobStartDeps, type PullJobStarted } from '../pull-job-start.js';
import { VALIDATION_FAILED_STATUS, fieldsFromZodIssues, validationFailure } from '../validation-failure.js';
import { refuseUngrantedSyncAct, syncRefusalResponse } from './automation-sync-gate.js';
import { capabilityUnavailable } from './unavailable.js';

/** The door's literal segment (`NAMESPACE_POSITION_LITERALS.automation`). */
const SYNC_RUN_SEGMENT = '_sync-run';

/** Whether the request addresses this door. */
export function isSyncRunDoor(parts: readonly string[], method: string): boolean {
    return parts.length === 1 && parts[0] === SYNC_RUN_SEGMENT && method === 'POST';
}

/** The synced-data gate, in this door's words. */
export function refuseUngrantedSyncRun(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    delegated: string | undefined,
): HttpDispatcherResult | undefined {
    return refuseUngrantedSyncAct(deps, context, delegated, {
        because: 'Starting a sync reads another system and overwrites the synced records, so',
        act: 'Starting a sync',
        noOrganization: 'A sync runs in your current organization, and this request has none. Switch to the organization whose data you mean.',
    });
}

function startedMessage(job: string, started: PullJobStarted): string {
    const said = `Job '${job}' has started. How it goes is on sys_sync_run ${started.runId}.`;
    return started.scheduled ? said : `${said} Nothing runs on a schedule in this deployment, so this job runs only when somebody starts it.`;
}

/** Serve the door, past {@link refuseUngrantedSyncRun}. */
export async function respondToSyncRun(
    deps: DomainHandlerDeps,
    automationService: unknown,
    body: unknown,
    query: unknown,
    context: HttpProtocolContext,
    sources: Omit<PullJobStartDeps, 'automation'>,
): Promise<HttpDispatcherResult> {
    const queryRefusal = unknownQueryParamRefusalMessage(query, []);
    if (queryRefusal !== undefined) return { handled: true, response: deps.error(queryRefusal, 400, { code: 'VALIDATION_ERROR' }) };
    const parsed = RunPullJobRequestSchema.safeParse(body);
    if (!parsed.success) {
        const fields = fieldsFromZodIssues(parsed.error.issues, body);
        const message = `Invalid sync request: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`;
        return { handled: true, response: deps.errorFromThrown(validationFailure(message, fields), VALIDATION_FAILED_STATUS) };
    }
    const automation = automationService as IAutomationService;
    if (typeof automation.startConnectorSourcePull !== 'function') return capabilityUnavailable(deps, context, 'automation');
    const { package: packageId, job } = parsed.data;
    let started: PullJobStarted;
    try {
        started = await startPullJob({ ...sources, automation: automation as PullJobStartDeps['automation'] }, {
            package: packageId,
            job,
            // The gate refused a request without one.
            organizationId: context.executionContext!.tenantId!,
            ...(context.executionContext?.userId ? { userId: context.executionContext.userId } : {}),
        });
    } catch (error) {
        return { handled: true, response: syncRefusalResponse(deps, error) };
    }
    const answer = deps.success({
        runId: started.runId, package: packageId, job, mapping: started.mapping, scheduled: started.scheduled, message: startedMessage(job, started),
    });
    return { handled: true, response: { ...answer, status: 202 } };
}
