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
import { declaredRefusalMessage, looksLikeInternalErrorLeak, resolveThrownHttpError } from '@objectstack/types';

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
    /**
     * The signed-in user who asked, for the service's log of who purged. It is
     * no right to ask about: the door has checked `manage_metadata`, and the
     * service reads and deletes as the system. So the count and the purge never
     * depend on which records this user may see or delete. The chat's removal of
     * sample data works with the person's own rights, and may leave more.
     */
    userId: string;
    /**
     * The caller's active organization, checked against their memberships. Set
     * exactly when the environment separates its organizations; then only rows
     * of this organization are counted and deleted. A row that names no
     * organization, or whose object has none, is then in no number and stays.
     * Absent: the environment keeps no such separation, and the app's sample
     * rows are judged wherever they are.
     *
     * It limits which sample rows the call is about, not what can hold one: a
     * record of any organization, and of any app, holds the sample row it
     * depends on.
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
    /**
     * A sample row with a stored value that was changed after the load, by a
     * person, a flow or a hook. A load of the app's own seed data (an upgrade,
     * a re-seed) is no such change, and neither is a value the platform
     * computes. When the service cannot tell whether the row was changed, it
     * stays and counts here.
     */
    edited?: number;
}

/**
 * What a purge would do now, by the purge's own rule.
 *
 * A row that cannot be judged (two rows carry one sample's key, or what hangs
 * under it cannot be read) is in no number here: a purge would leave it and
 * count it in {@link SampleDataPurge.errors}. Write it to the log.
 */
export interface SampleDataCount {
    /** Rows a purge would delete now. */
    count: number;
    /** Rows a purge would leave, when there are any. */
    kept?: KeptSampleData;
}

/**
 * What a purge did. A sample row that was gone already, also one that another
 * call deleted meanwhile, is in no number. So a second call is safe, and so are
 * two at once.
 */
export interface SampleDataPurge {
    /**
     * Sample rows the purge deleted, each once, also one that went with its
     * parent. Rows of the platform's own bookkeeping that went along are not
     * counted.
     */
    deleted: number;
    /**
     * Sample rows the purge should have deleted and could not, or could not
     * judge. They are still there, and they are in no other number.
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
 * or deletes them, and they are in no reason of `kept`. One that depends on a
 * sample row holds it, as a record somebody added does.
 *
 * Both answer `null` for an app that no installation brought into this
 * environment: one that is not there, one built in the environment, one the
 * environment starts from its configuration. An installed app that holds no
 * sample rows answers `count` 0 / `deleted` 0.
 *
 * To refuse, throw an error with `refusal: true`, a `status` from 400 to 599
 * and a registered `code` (not ready: `503` / `SERVICE_UNAVAILABLE`). Its
 * message is passed on, unless it reads like an internal one. ⛔ A purge that
 * refuses this way has deleted nothing.
 *
 * Every other error that leaves a method is a failure, also one with a `status`
 * and a `code` of its own, such as the engine's `403` for one row. The door
 * answers `500 INTERNAL_ERROR`, says of a purge that some records may be
 * deleted, and logs the cause. So a purge catches what one row throws, counts
 * the row in `errors`, goes on, and answers.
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
 * The answer to an error the service meant as a refusal, by the three marks
 * {@link SampleDataCleanup} asks for; `undefined` for every other error, which
 * is a failure whatever status it carries.
 */
function declaredRefusal(err: unknown): SampleDataAnswer | undefined {
    if ((err as { refusal?: unknown } | null | undefined)?.refusal !== true) return undefined;
    const { declaredStatus, declaredCode, code, message } = resolveThrownHttpError(err);
    if (declaredStatus === undefined || declaredStatus < 400 || declaredStatus > 599 || declaredCode !== code) return undefined;
    const said = declaredStatus >= 500 ? declaredRefusalMessage(err) : looksLikeInternalErrorLeak(message) ? undefined : message;
    return refusal(declaredStatus, code, said?.trim() ? said : 'The environment refused. Nothing was deleted.');
}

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

    let answer: SampleDataCount | SampleDataPurge | null;
    try {
        answer = call === 'count' ? await service.countAppSampleData(request) : await service.purgeAppSampleData(request);
    } catch (err) {
        return declaredRefusal(err) ?? unread(err);
    }
    if (answer === null) return refusal(404, 'RESOURCE_NOT_FOUND', `No app '${manifestId}' is installed in this environment.`);
    // The call decides which numbers are due, not the shape that came back.
    const { count, deleted, errors, kept: left } = (answer ?? {}) as Partial<SampleDataCount & SampleDataPurge>;
    const kept = keptOnWire(left);
    if (kept === null) return unread();
    const stays = kept ? { kept } : {};
    if (call === 'count') {
        return isCount(count) ? { status: 200, body: { success: true, data: { manifestId, count, ...stays } } } : unread();
    }
    if (!isCount(deleted) || !isCount(errors)) return unread();
    return {
        status: 200,
        body: { success: true, data: { manifestId, deleted, errors, ...stays, withSampleData: errors > 0 || kept !== undefined } },
    };
}
