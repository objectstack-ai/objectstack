// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48217] *Purge sample data* on a hosted environment: the two doors' answers,
 * and the service of the environment that does the work.
 *
 *   GET  /api/v1/cloud-connection/installed/:manifestId/sample-data
 *   POST /api/v1/cloud-connection/installed/:manifestId/purge-sample-data
 *
 * ## Who decides which rows go
 *
 * The environment's own {@link SAMPLE_DATA_CLEANUP_SERVICE}, which the host
 * registers. This package holds no rule of its own about sample rows on a
 * hosted environment: the count and the purge ask the same service, so the
 * dialog never promises what the purge does not do. The door adds what a
 * caller may not be trusted with: the session, `manage_metadata` and the
 * vetted organization (`cloud-connection-plugin.ts`).
 *
 * ## A host without the two methods
 *
 * The service existed before the two methods did, with calls that cannot be
 * limited to one app and do not look for rows that added records depend on.
 * ⛔ Those calls are never used here, not even as a fallback. A service without
 * both methods, or no service, answers `404 RESOURCE_NOT_FOUND`, and the
 * Console then draws no menu.
 */

import { isServiceNotRegisteredError } from '@objectstack/core';
import { resolveThrownHttpError } from '@objectstack/types';

/** The service name a host registers its {@link SampleDataCleanup} under, on the environment's kernel. */
export const SAMPLE_DATA_CLEANUP_SERVICE = 'sample-data-cleanup';

/** What both methods of {@link SampleDataCleanup} are asked. */
export interface SampleDataRequest {
    /**
     * The one app the call is about: the manifest id of a managed install, or
     * the base id of an unmanaged copy. ⛔ No other app's rows are counted,
     * read into the numbers, or deleted.
     */
    manifestId: string;
    /** The signed-in user who asked. The door has checked `manage_metadata`; the service asks no right again. */
    userId: string;
    /**
     * The caller's active organization, checked against their memberships. Set
     * exactly when the environment separates its organizations; then only rows
     * of this organization are counted and deleted. Absent: the environment
     * keeps no such separation, and the app's sample rows are judged wherever
     * they are.
     */
    organizationId?: string;
}

/**
 * The sample rows that stay, by reason. Each row is counted once, under the
 * first reason that applies, in the order of the members. Whole numbers.
 */
export interface KeptSampleData {
    /** A record somebody added needs this row, or would be deleted with it. */
    holdingRecords: number;
    /** A sample row that stays needs this row. */
    needed: number;
    /** The row is where a sample belongs, and nothing shows that it is one. */
    unclear?: number;
    /** A sample row that somebody changed. */
    edited?: number;
}

/** What a purge would do now, by the purge's own rule. */
export interface SampleDataCount {
    /** Rows a purge would delete now. */
    count: number;
    /** Rows a purge would leave, when there are any. */
    kept?: KeptSampleData;
}

/** What a purge did. */
export interface SampleDataPurge {
    /** Rows the purge deleted. */
    deleted: number;
    /**
     * Rows the purge should have deleted and could not. They are still there,
     * and they are in no other number.
     */
    errors: number;
    /** Rows the purge left on purpose, when there are any. */
    kept?: KeptSampleData;
}

/**
 * The two methods a host's {@link SAMPLE_DATA_CLEANUP_SERVICE} adds for *Purge
 * sample data* on an app's page.
 *
 * A sample row is a row the app's own seed data loaded. Rows of a seed set the
 * app declares with `sample: false` are no sample rows: neither method counts
 * or deletes them, and they are in no reason of `kept`.
 *
 * Both answer `null` for an app that is not installed in this environment. An
 * installed app that holds no sample rows answers `count` 0 / `deleted` 0.
 *
 * To refuse, throw an error with a `status` and a registered `code` (not ready:
 * `503` / `SERVICE_UNAVAILABLE`); its message is passed on. ⛔ A purge that
 * refuses this way has deleted nothing. A purge that deleted some rows answers
 * with `errors`, and does not throw.
 *
 * Telling the control plane that an installation no longer holds sample data
 * is the host's part, and its failure is no failure of the purge.
 */
export interface SampleDataCleanup {
    /** Count what {@link purgeAppSampleData} would delete and leave now. Writes nothing. */
    countAppSampleData(request: SampleDataRequest): Promise<SampleDataCount | null>;
    /** Delete the sample rows of one app. */
    purgeAppSampleData(request: SampleDataRequest): Promise<SampleDataPurge | null>;
}

/** One answer of the two doors: the status and the JSON body. */
export interface SampleDataAnswer {
    status: number;
    body:
        | { success: true; data: Record<string, unknown> }
        | { success: false; error: { code: string; message: string } };
}

/** The slice of a kernel, or of the plugin context, the service is read from. */
interface ServiceSource {
    getServiceAsync?<T = unknown>(name: string): Promise<T>;
    getService?<T = unknown>(name: string): T;
}

const refusal = (status: number, code: string, message: string): SampleDataAnswer =>
    ({ status, body: { success: false, error: { code, message } } });

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * The wire's `kept`: its parts and their sum, or `undefined` when nothing
 * stays. `null` when a part is no whole number.
 */
function keptOnWire(kept: KeptSampleData | undefined): Record<string, number> | undefined | null {
    if (kept === undefined || kept === null) return undefined;
    const { holdingRecords, needed, unclear = 0, edited = 0 } = kept;
    if (![holdingRecords, needed, unclear, edited].every(isCount)) return null;
    const count = holdingRecords + needed + unclear + edited;
    if (count === 0) return undefined;
    return {
        count, holdingRecords, needed,
        ...(unclear > 0 ? { unclear } : {}),
        ...(edited > 0 ? { edited } : {}),
    };
}

/**
 * The environment's cleanup service when it has both methods, else `null`. A
 * service that is registered and could not be built is thrown on: it is not
 * ready, which is not the same as absent.
 */
async function sampleDataCleanupOf(source: ServiceSource | undefined): Promise<SampleDataCleanup | null> {
    let service: Partial<SampleDataCleanup> | undefined;
    try {
        service = typeof source?.getServiceAsync === 'function'
            ? await source.getServiceAsync<Partial<SampleDataCleanup>>(SAMPLE_DATA_CLEANUP_SERVICE)
            : source?.getService?.<Partial<SampleDataCleanup>>(SAMPLE_DATA_CLEANUP_SERVICE);
    } catch (err) {
        if (isServiceNotRegisteredError(err)) return null;
        throw err;
    }
    return typeof service?.countAppSampleData === 'function' && typeof service.purgeAppSampleData === 'function'
        ? service as SampleDataCleanup
        : null;
}

/**
 * Answer one of the two doors for a caller the door has admitted. `report`
 * takes what an operator should read of a failure the caller is not told about.
 */
export async function answerSampleDataCall(
    call: 'count' | 'purge',
    source: ServiceSource | undefined,
    request: SampleDataRequest,
    report: (message: string, err?: unknown) => void,
): Promise<SampleDataAnswer> {
    const { manifestId } = request;
    let service: SampleDataCleanup | null;
    try {
        service = await sampleDataCleanupOf(source);
    } catch (err) {
        report(`the environment's '${SAMPLE_DATA_CLEANUP_SERVICE}' service could not be read`, err);
        return refusal(503, 'SERVICE_UNAVAILABLE', 'The sample data of this environment cannot be read yet. Nothing was deleted.');
    }
    if (!service) return refusal(404, 'RESOURCE_NOT_FOUND', 'This environment does not offer to purge the sample data of one app.');

    const unread = (err?: unknown): SampleDataAnswer => {
        report(`the sample data ${call} of '${manifestId}' failed`, err);
        return refusal(500, 'INTERNAL_ERROR', call === 'count'
            ? `The sample data of '${manifestId}' could not be counted. Nothing was deleted.`
            : `The purge of the sample data of '${manifestId}' did not finish, and some of its records may be deleted. Open the app's page again to see what is left.`);
    };

    let data: Record<string, unknown>;
    try {
        const answer = call === 'count' ? await service.countAppSampleData(request) : await service.purgeAppSampleData(request);
        if (!answer) return refusal(404, 'RESOURCE_NOT_FOUND', `No app '${manifestId}' is installed in this environment.`);
        const kept = keptOnWire(answer.kept);
        if (kept === null) return unread();
        if ('deleted' in answer) {
            const { deleted, errors } = answer;
            if (!isCount(deleted) || !isCount(errors)) return unread();
            data = { manifestId, deleted, errors, ...(kept ? { kept } : {}), withSampleData: errors > 0 || kept !== undefined };
        } else {
            if (!isCount(answer.count)) return unread();
            data = { manifestId, count: answer.count, ...(kept ? { kept } : {}) };
        }
    } catch (err) {
        const declared = resolveThrownHttpError(err);
        if (declared.declaredStatus === undefined) return unread(err);
        return refusal(declared.declaredStatus, declared.code, declared.message);
    }
    return { status: 200, body: { success: true, data } };
}
