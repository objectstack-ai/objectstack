// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] Start one pull job now, outside its schedule.
 *
 * The job is found among the served ones by its package and its name, whoever
 * wrote it (a package, or a person through the metadata API), and judged by the
 * rules its schedulers judge it by. The pull is then started on the automation
 * service directly, never through `IJobService.trigger`: where the deployment
 * runs no scheduled work no job is registered there, and that is where a person
 * needs this most. So the run has its `sys_sync_run` record and no
 * `sys_job_run` row, and the job's `retryPolicy` and `timeoutMs`, which shape an
 * unattended run, do not apply.
 *
 * Once the one job is found, its organization is judged first, then whether the
 * host lets this kernel run scheduled work at all, then the job itself. The deployment's own switch does
 * not govern a start by hand; a host that turned the kernel off does.
 *
 * Who may ask is the door's question (`./domains/automation-sync-gate.ts`).
 */

import type { IAutomationService, Logger } from '@objectstack/spec/contracts';
import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { isPullOnlyJob, JobSchema } from '@objectstack/spec/system';
import { shippedByPackage, storedInEnvironment, type AppAutomationOwner } from '@objectstack/core';
import { isTenantAuthored } from '@objectstack/metadata-core';
import { resolveTenancyPosture } from '@objectstack/types';
import { jobExecutionContext, resolveJobOrganization, resolveJobPullOrganization } from './app-artifact-handlers.js';
import { judgePullJobOrganization } from './pull-job-organization.js';

/** Why a job was not started, before the pull itself was asked. */
export type PullJobStartRefusalReason =
    | 'job_not_found'
    /** The package declares the name more than once, so no scheduler runs it either. */
    | 'job_name_refused'
    /** The host turned scheduled work off for this kernel, for a reason of its own. */
    | 'sync_off_by_host'
    /** The job runs code; this starts pulls only. */
    | 'job_not_a_pull'
    | 'job_invalid'
    | 'job_disabled'
    | 'job_organization_missing'
    | 'job_organization_other';

/** A refused start: an ADR-0112 `code` + `status`, and the reason. Nothing was read or written. */
export class PullJobStartError extends Error {
    constructor(readonly code: string, readonly status: number, readonly reason: PullJobStartRefusalReason, message: string) {
        super(message);
        this.name = 'PullJobStartError';
    }
}

export interface PullJobStartRequest {
    /** A package id, or `_env` for a job no package holds. */
    package: string;
    job: string;
    /** The requester's current organization, from the execution context. */
    organizationId: string;
    userId?: string;
}

export interface PullJobStarted {
    runId: string;
    mapping: string;
    /** Whether the deployment also runs this job on its schedule; `true` where it cannot say. */
    scheduled: boolean;
}

export interface PullJobStartDeps {
    automation: Pick<IAutomationService, 'getScheduledWorkState'> & Required<Pick<IAutomationService, 'startConnectorSourcePull'>>;
    /** The served `job` items (`protocol.getMetaItemsForExecution`): a disabled package's are not among them. */
    listJobs: () => Promise<readonly unknown[]>;
    /** The data engine, for the organization of a job that declares none. */
    ql: unknown;
    logger: Logger;
}

type Rec = Record<string, unknown>;

/** The organization `item` runs in, as its schedulers resolve it; `undefined` when none is declared or derived. */
function organizationOf(deps: PullJobStartDeps, item: Rec): Promise<string | undefined> {
    return resolveJobPullOrganization(deps.ql, resolveJobOrganization(item), (error) => deps.logger.warn(
        `[PullJobStart] job '${String(item.name)}' declares no organization, and the one its rows would be written into could not be resolved`,
        { job: item.name, error: error instanceof Error ? error.message : String(error) },
    ));
}

/**
 * Whose job `item` is, for what its pull writes: the environment's, stored here
 * in its package, or shipped by the package, which the registry must hold it as.
 */
function ownerOf(deps: PullJobStartDeps, request: PullJobStartRequest, item: Rec): AppAutomationOwner | undefined {
    if (request.package === ENVIRONMENT_ADDRESS_SEGMENT) return storedInEnvironment(null);
    if (isTenantAuthored(item)) return storedInEnvironment(request.package);
    const { registry } = (deps.ql ?? {}) as { registry?: { getArtifactItem?: (type: string, name: string, packageId: string) => unknown } };
    return registry?.getArtifactItem?.('job', request.job, request.package) ? shippedByPackage(request.package) : undefined;
}

/** The one job the request names, and the organization it runs in. */
async function findJob(deps: PullJobStartDeps, request: PullJobStartRequest): Promise<{ item: Rec; organization?: string }> {
    const packageId = request.package === ENVIRONMENT_ADDRESS_SEGMENT ? undefined : request.package;
    const held = (await deps.listJobs()).filter((item): item is Rec => {
        const job = item as Rec | null;
        return job?.name === request.job && (typeof job._packageId === 'string' ? job._packageId : undefined) === packageId;
    });
    const words = packageId === undefined ? `the environment's job '${request.job}'` : `job '${request.job}' of ${packageId}`;
    if (held.length === 0) {
        throw new PullJobStartError('RESOURCE_NOT_FOUND', 404, 'job_not_found',
            `No ${words.replace(/^the /, '')} is served. Check the name and the package, and that the package is switched on.`);
    }
    if (held.length > 1) {
        throw new PullJobStartError('RESOURCE_CONFLICT', 409, 'job_name_refused',
            `There is more than one ${words.replace(/^the /, '')}, so none of them runs. Give each job its own name.`);
    }
    const organization = await organizationOf(deps, held[0]!);
    // Of another organization's job nothing else is said, and that organization is not named.
    if (organization !== undefined && organization !== request.organizationId) {
        throw new PullJobStartError('PERMISSION_DENIED', 403, 'job_organization_other',
            `Job '${request.job}' runs in another organization. Switch to that organization to start it.`);
    }
    return { item: held[0]!, ...(organization === undefined ? {} : { organization }) };
}

/** Refuse, or start the pull and answer its run. A refusal of the pull itself is the automation service's, unchanged. */
export async function startPullJob(deps: PullJobStartDeps, request: PullJobStartRequest): Promise<PullJobStarted> {
    const { item, organization } = await findJob(deps, request);
    const { job: name } = request;
    const schedule = deps.automation.getScheduledWorkState?.();
    if (schedule?.hostDisabled) {
        throw new PullJobStartError('RESOURCE_CONFLICT', 409, 'sync_off_by_host', `Job '${name}' was not started: ${schedule.reason ?? 'the host turned scheduled work off.'}`);
    }
    if (!isPullOnlyJob(item)) {
        throw new PullJobStartError('VALIDATION_ERROR', 400, 'job_not_a_pull',
            `Job '${name}' runs code and declares no \`pull\`. Only a job that pulls data can be started here.`);
    }
    // Judged before the parse, which fills it in.
    if (item.enabled === false) {
        throw new PullJobStartError('RESOURCE_CONFLICT', 409, 'job_disabled', `Job '${name}' is switched off. Switch it on, then start it.`);
    }
    const parsed = JobSchema.safeParse(Object.fromEntries(Object.entries(item).filter(([key]) => !key.startsWith('_'))));
    if (!parsed.success) {
        const [issue] = parsed.error.issues;
        throw new PullJobStartError('VALIDATION_ERROR', 422, 'job_invalid',
            `Job '${name}' is not valid (${issue?.path.map(String).join('.') || 'job'}: ${issue?.message}). Correct it and save it again.`);
    }
    const job = parsed.data;
    const undeclared = judgePullJobOrganization(job, resolveTenancyPosture());
    if (undeclared) throw new PullJobStartError('VALIDATION_ERROR', 422, 'job_organization_missing', undeclared.message);
    const mapping = job.pull!.mapping;
    const { runId } = await deps.automation.startConnectorSourcePull({
        mapping,
        context: jobExecutionContext(organization, ownerOf(deps, request, item)),
        trigger: 'manual',
        ...(request.package === ENVIRONMENT_ADDRESS_SEGMENT ? {} : { callerPackageId: request.package }),
        ...(request.userId ? { requestedBy: request.userId } : {}),
    });
    return { runId, mapping, scheduled: schedule?.enabled ?? true };
}
