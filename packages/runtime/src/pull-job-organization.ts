// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D8] Under a walled tenancy posture a pull job declares the
 * organization it runs in.
 *
 * ## The rule
 *
 * Under `isolated` and under `group`, an enabled job whose `pull` names a
 * mapping and that declares no usable `organization` is refused by name. A
 * scheduled pull has no session to inherit an organization from and no record
 * to derive one from, and none is ever chosen for it, so the rows it copies
 * would have no organization to be written into. Under `single` nothing is
 * owed: the install's one organization is resolved beneath each write.
 *
 * Only the pull form is judged here. A `body` or `handler` job keeps the rule
 * scheduled flows bind by (`ScheduledWorkPolicy.requiresActingOrganization`):
 * required under `isolated`, optional under `group`.
 *
 * ## One judge, every door
 *
 * {@link judgePullJobOrganization} is the one reading of one job and
 * {@link collectPullJobsWithoutOrganization} the same reading over an
 * artifact; both answer the same sentence. Each door decides what a refusal
 * means there:
 *
 *  - the boot (`AppPlugin`, on `kernel:ready`) is refused
 *    ({@link PullJobOrganizationMissingError}), before any job of the app is
 *    armed. For an app `os plugin install` installed it also names the way out
 *    ({@link refusalOfInstalledPlugin}): the install does not judge the rule,
 *    because an artifact carries its jobs only inside its entry module, and
 *    the install does not run the plugin's code;
 *  - the install-local install route answers `422` before anything lands;
 *  - the install-local rehydrate does not arm the job and says so once at
 *    `error`: an entry an earlier build installed cannot be edited without
 *    booting, so it never stops the boot.
 *
 * The scheduled-work switch is the CALLER's question, not this module's: with
 * it off a boot arms no package job and so judges none, while an install judges
 * regardless, because its author is there to fix the job.
 */

import { JobSchema } from '@objectstack/spec/system';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import { resolveTenancyPosture } from '@objectstack/types';
import { resolveJobOrganization } from './app-artifact-handlers.js';
import { collectBundleJobs } from './app-plugin.js';

/** One pull job that declares no organization, and the mapping its `pull` names. */
export interface PullJobWithoutOrganization {
    name: string;
    mapping: string;
}

/** The refusal every door answers with: which jobs, under which posture, and what to change. */
export interface PullJobOrganizationRefusal {
    /** The pull executor's own token for a pull that runs in no organization. */
    reason: 'job_organization_missing';
    posture: TenancyPosture;
    jobs: readonly PullJobWithoutOrganization[];
    /** The sentence the author acts on: the jobs, the rule and the remedy. */
    message: string;
}

function refusalOf(posture: TenancyPosture, jobs: readonly PullJobWithoutOrganization[]): PullJobOrganizationRefusal {
    const one = jobs.length === 1;
    const named = jobs.map((j) => `'${j.name}' (pull of mapping '${j.mapping}')`).join(', ');
    return {
        reason: 'job_organization_missing',
        posture,
        jobs,
        message: `${one ? 'job' : 'jobs'} ${named} ${one ? 'declares' : 'declare'} no \`organization\`, and this deployment runs the `
            + `'${posture}' tenancy posture, under which a pull job declares the organization it runs in: a scheduled run has no `
            + 'session to inherit one from, and none is ever chosen for it, so the rows it pulls would belong to no organization. '
            + `Declare it on ${one ? 'the job' : 'each job'}: \`organization: '<sys_organization.id>'\`. Rows wanted in several `
            + 'organizations are one job per organization.',
    };
}

/** The mapping a job's `pull` names, when it names one. */
function pulledMappingOf(job: { pull?: unknown }): string | undefined {
    if (job.pull === undefined) return undefined;
    const parsed = JobSchema.shape.pull.safeParse(job.pull);
    return parsed.success ? parsed.data?.mapping : undefined;
}

function judged(job: { name?: unknown; pull?: unknown; organization?: unknown }): PullJobWithoutOrganization | undefined {
    const mapping = pulledMappingOf(job);
    if (mapping === undefined || resolveJobOrganization(job) !== undefined) return undefined;
    return { name: String(job.name), mapping };
}

/**
 * Does `job`, under `posture`, owe an organization it does not declare?
 * `undefined` when it owes none: not a pull job, an organization declared, or a
 * posture with no wall. `enabled` is not read: the caller holds the job it asks
 * about.
 */
export function judgePullJobOrganization(
    job: { name?: unknown; pull?: unknown; organization?: unknown },
    posture: TenancyPosture,
): PullJobOrganizationRefusal | undefined {
    if (!postureEnforcesWall(posture)) return undefined;
    const missing = judged(job);
    return missing && refusalOf(posture, [missing]);
}

/**
 * {@link judgePullJobOrganization} over every ENABLED job of an artifact, in
 * one refusal naming them all; `undefined` when none owes anything. Reads the
 * jobs the binder schedules (`collectBundleJobs`). `posture` defaults to the
 * deployment's ({@link resolveTenancyPosture}).
 *
 * @throws what {@link resolveTenancyPosture} throws on an unrecognized posture.
 */
export function collectPullJobsWithoutOrganization(
    bundle: unknown,
    posture: TenancyPosture = resolveTenancyPosture(),
): PullJobOrganizationRefusal | undefined {
    if (!postureEnforcesWall(posture)) return undefined;
    const jobs = collectBundleJobs(bundle)
        .filter((job) => job?.name && job.enabled !== false)
        .map(judged)
        .filter((missing): missing is PullJobWithoutOrganization => missing !== undefined);
    return jobs.length > 0 ? refusalOf(posture, jobs) : undefined;
}

/**
 * The boot refusal: the app's pull jobs that declare no organization under a
 * walled posture, named, with the remedy. Thrown from a `kernel:ready` handler,
 * so the kernel rolls back and the process does not start.
 */
export class PullJobOrganizationMissingError extends Error {
    readonly reason: PullJobOrganizationRefusal['reason'];
    readonly posture: TenancyPosture;
    readonly appId: string;
    readonly jobs: readonly PullJobWithoutOrganization[];

    constructor(appId: string, refusal: PullJobOrganizationRefusal) {
        super(
            `The boot is refused: in app '${appId}', ${refusal.message} Then restart. A deployment that runs no `
            + 'package-authored scheduled work arms no pull job, and its boot is not refused.',
        );
        this.name = 'PullJobOrganizationMissingError';
        this.reason = refusal.reason;
        this.posture = refusal.posture;
        this.appId = appId;
        this.jobs = [...refusal.jobs];
    }
}

/**
 * `error` for an app that is the installed plugin `installedId`: the operator
 * reading it did not write the job, so it names what they can do instead.
 */
export function refusalOfInstalledPlugin(error: PullJobOrganizationMissingError, installedId: string): PullJobOrganizationMissingError {
    const refusal = refusalOf(error.posture, error.jobs);
    return new PullJobOrganizationMissingError(error.appId, {
        ...refusal,
        message: `${refusal.message} This app is the installed plugin '${installedId}', so that is its publisher's to declare: `
            + `install a version that does, or remove it with \`os plugin uninstall ${installedId}\` `
            + `(\`os plugin disable ${installedId}\` keeps it installed and does not load it).`,
    });
}
