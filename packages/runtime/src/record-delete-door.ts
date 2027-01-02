// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Record deletes an AI door asks a person about ("Deletes" of
 * `AI_ACTION_CONFIRMATION_CAPABILITY`, `@objectstack/spec/contracts`, #48181):
 * the host's two halves.
 *
 * - {@link mcpDeleteDoor}: what the HTTP `/mcp` bridge tells the MCP delete
 *   tools (`McpDeleteDoor`, `@objectstack/mcp`): whether the recycle bin keeps a
 *   delete, whether the caller may delete at all, how many single deletes they
 *   have left, and the hand-off to the host's pending-confirmation service.
 * - {@link dispatchRecordDelete}: the approval. The service calls it once the
 *   person confirmed, and it deletes exactly the records they were shown, as
 *   them, through the delete every other door runs: the same exposure,
 *   permissions, row rules and delete rules, one record at a time.
 *
 * What the approval does not do: it never deletes a record that changed since
 * the person was asked (each record's `version`), and it deletes nothing when
 * the item said the recycle bin keeps the records and now it does not.
 */

import { ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, shouldDenyAnonymous, type ObjectKernel } from '@objectstack/core';
import {
    AI_ACTION_CONFIRMATION_MEMBER,
    type ActionConfirmationRequiredDetails,
    type II18nService,
    type ISecurityService,
    type AIActionConfirmation,
    type RecordDeleteConfirmationHandOff,
    type RecordDeleteTarget,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { renderOperationMessage } from '@objectstack/spec/system';
import { recycleBinKeepsDeletesOf } from '@objectstack/objectql';
import { earnedAnswerOf, isServerFault, logServerFault, mapDataError, staleSummaryAnswerLines, type SummaryRecomputeRefusal } from '@objectstack/types';
import * as actionExec from './action-execution.js';
import { hostDispatcherFor, type ActionDispatchAnswer, type PlaceRequestInEnvironment } from './action-dispatch.js';
import type { DomainHandlerDeps } from './domain-handler-registry.js';
import type { HttpProtocolContext } from './http-dispatcher.js';
import { resolveKernelCache } from './security/kernel-cache.js';
import { singleDeleteStore, takeSingleDelete } from './security/single-delete-window.js';
import { validationFailure, validationFailureDetails, VALIDATION_FAILED_STATUS } from './validation-failure.js';

/** Whether a delete of a record of `object` in this request's environment is for good. */
async function deleteIsPermanent(deps: DomainHandlerDeps, context: HttpProtocolContext, object: string): Promise<boolean> {
    const ql: any = await deps.getObjectQL(context, context.environmentId);
    return !recycleBinKeepsDeletesOf(ql?.registry, object);
}

/**
 * Of `recordIds`, the ones a person can be asked about, in the data door's
 * words when there is none: the object's own exposure, then the delete right on
 * the object, then, for a caller without it, on each record (`allowDeleteOwn`).
 * What else depends on the record is judged when it is deleted. No security
 * service, no permission set to deny with, as at the data door.
 */
async function admittedDeletes(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    object: string,
    recordIds: readonly string[],
    ec: ExecutionContext | undefined,
): Promise<{ recordIds: readonly string[]; refusal?: unknown }> {
    const envId = context.environmentId;
    await actionExec.refuseUnexposedDataAction(deps, context, 'delete', object, envId, ec, 'refuse');
    if (recordIds.length === 0) return { recordIds }; // Nothing to refuse.
    const security: Partial<ISecurityService> | undefined = await deps.resolveService(context, 'security', envId);
    if (typeof security?.explain !== 'function') return { recordIds };
    const explain = security.explain.bind(security);
    // A throw is a denial, never read as a grant.
    const asked = (of: { recordId?: string; recordIds?: string[] }) =>
        explain({ object, operation: 'delete', ...of }, ec).catch(() => undefined);
    if ((await asked({}))?.allowed === true) return { recordIds };
    // The object's answer does not count `allowDeleteOwn`: the records' does.
    // One question for the set; a service that answers no set is asked per record.
    const set = await asked({ recordIds: [...recordIds] });
    const admitted: string[] = [];
    for (const [i, id] of recordIds.entries()) {
        const verdict = set && (set.records ? set.records[i] : (await asked({ recordId: id }))?.record);
        if (verdict?.visible === true) admitted.push(id);
    }
    const i18n: II18nService | undefined = await deps.resolveService(context, 'i18n', envId).catch(() => undefined);
    const translate = typeof i18n?.t === 'function'
        ? (key: string, locale: string, params?: Record<string, unknown>) => i18n.t(key, locale, params)
        : undefined;
    const refusal = Object.assign(new Error(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: ec?.locale, translate })), {
        name: 'PermissionDeniedError',
        code: 'PERMISSION_DENIED',
        status: 403,
    });
    if (admitted.length === 0) throw refusal;
    return { recordIds: admitted, ...(admitted.length < recordIds.length ? { refusal } : {}) };
}

/** What the HTTP `/mcp` bridge answers the delete tools with: `McpDeleteDoor` of `@objectstack/mcp`, bound to this request's caller. */
export function mcpDeleteDoor(deps: DomainHandlerDeps, context: HttpProtocolContext, ec: ExecutionContext | undefined) {
    const envId = context.environmentId;
    return {
        permanent: (object: string) => deleteIsPermanent(deps, context, object),
        admit: (object: string, recordIds: readonly string[]) => admittedDeletes(deps, context, object, recordIds, ec),
        takeSingleDelete: async () => {
            const person = ec?.onBehalfOf?.userId ?? ec?.userId;
            if (!person) return undefined;
            const service = (name: string): Promise<unknown> => deps.getRequestKernelService(context, name);
            const store = singleDeleteStore(
                (context.kernel as object | undefined) ?? deps,
                () => resolveKernelCache({ getKernel: () => ({ getServiceAsync: service }) } as unknown as Parameters<typeof resolveKernelCache>[0]),
                deps.logger,
            );
            return takeSingleDelete(store, `mcp-single-deletes:${envId ?? ''}:${person}`, deps.logger ?? console);
        },
        submit: async (handOff: RecordDeleteConfirmationHandOff): Promise<{ pendingId: string } | { unavailable: 'none' | 'not_accepted' }> => {
            const service = await actionExec.resolveActionConfirmationService(deps, context, envId);
            if (!service) return { unavailable: 'none' };
            if (!service.accepts?.includes(handOff.kind)) return { unavailable: 'not_accepted' };
            return service.submit(handOff, ec as ExecutionContext);
        },
    };
}

/** {@link dispatchRecordDelete}'s input: the handed-off delete, and who approved it. */
export interface RecordDeleteDispatchRequest extends AIActionConfirmation {
    /** The person who approved, as the host authenticated them. */
    executionContext: ExecutionContext;
    /** The environment the records are in, placed as `dispatchAction`'s is. */
    environmentId?: string;
    /** The hand-off's `objectName`. */
    objectName: string;
    /** The hand-off's `records`, in its order. */
    records: readonly Pick<RecordDeleteTarget, 'id' | 'version'>[];
    /** The hand-off's `permanent`: what the person was told. */
    permanent: boolean;
}

/** What became of one record. */
export interface RecordDeleteRowOutcome {
    id: string;
    /**
     * - `deleted`: gone; `recycleBinEntryId` names what keeps it, absent when nothing does.
     * - `not_found`: not there, or not readable by the person.
     * - `changed`: edited since they were asked. Not deleted.
     * - `refused`: a permission or a delete rule said no (`code`, `message`). Not deleted.
     * - `not_removed`: the delete ran and the record stays, which a few objects do (a reset).
     * - `failed`: a fault (`code`, `message`). The records after it are `not_attempted`.
     */
    status: 'deleted' | 'not_found' | 'changed' | 'refused' | 'not_removed' | 'failed' | 'not_attempted';
    recycleBinEntryId?: string;
    code?: string;
    message?: string;
}

/** The answer's `data`, and `error.details` when no record was deleted. */
export interface RecordDeleteDispatchOutcome {
    objectName: string;
    deleted: number;
    records: RecordDeleteRowOutcome[];
}

/** A row's outcome, with the status its refusal or fault answers when it is the whole answer. */
interface JudgedRow extends RecordDeleteRowOutcome {
    httpStatus?: number;
}

function recycledAs(answer: unknown): { recycleBinEntryId?: string } {
    const id = (answer as { recycleBinEntryId?: unknown } | null | undefined)?.recycleBinEntryId;
    return typeof id === 'string' && id !== '' ? { recycleBinEntryId: id } : {};
}

/** What a throw from one record's delete says about that record, read with the `/data` door's own classifier. */
function judgedThrow(err: any, objectName: string, id: string, logger: any): JudgedRow {
    // The record is gone and a parent's roll-up is stale: the delete it is.
    const earned = earnedAnswerOf(err);
    if (earned !== undefined) {
        for (const line of staleSummaryAnswerLines(err as SummaryRecomputeRefusal, objectName)) console.error(`[record-delete] ${line}`);
        return { id, status: 'deleted', ...recycledAs(earned) };
    }
    // The version check's own conflicts; a package's rule may throw the code about something else.
    if (err?.code === 'CONCURRENT_UPDATE' && ('currentVersion' in err || err.precondition === 'changed')) return { id, status: 'changed', code: err.code, httpStatus: 409 };
    const door = mapDataError(err, objectName);
    const code = typeof door.body.code === 'string' ? door.body.code : undefined;
    if (code === 'RECORD_NOT_FOUND') return { id, status: 'not_found', code, httpStatus: 404 };
    const fault = isServerFault(door.status);
    if (fault) logServerFault({ status: door.status, error: err, code, request: { method: 'DELETE', path: `/data/${objectName}/${id}` } }, logger);
    return {
        id,
        status: fault ? 'failed' : 'refused',
        ...(code !== undefined ? { code } : {}),
        message: String(door.body.userMessage ?? door.body.error ?? 'The record was not deleted.'),
        httpStatus: door.status,
    };
}

/**
 * {@link dispatchRecordDelete} over a dispatcher's deps, placed in an
 * environment by `place`.
 */
export async function dispatchRecordDeleteRequest(
    deps: DomainHandlerDeps,
    request: RecordDeleteDispatchRequest,
    place: PlaceRequestInEnvironment,
): Promise<ActionDispatchAnswer> {
    const answerError = (status: number, code: string, message: string, details: object = {}): ActionDispatchAnswer =>
        deps.error(message, status, { code, ...details }) as ActionDispatchAnswer;
    const ec = request?.executionContext as ExecutionContext | undefined;
    if (shouldDenyAnonymous({ userId: ec?.userId, isSystem: false, method: 'POST' })) {
        return answerError(ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);
    }
    // The approval is a person's own act, in the app. Nobody else gives it: no
    // agent, delegated or not, and no system context, which no rule would bind.
    if (ec?.principalKind === 'agent' || ec?.isSystem) {
        return answerError(403, 'PERMISSION_DENIED', 'A delete that waits for confirmation is approved by the person it was asked of, in the app. Nothing was deleted.');
    }
    const { objectName, records, permanent } = request;
    const malformed = typeof objectName !== 'string' || objectName === '' ? { field: 'objectName', message: '`objectName` is required' }
        : !Array.isArray(records) || records.length === 0 || records.some((r) => typeof r?.id !== 'string' || r.id === '' || (r.version !== undefined && typeof r.version !== 'string'))
            ? { field: 'records', message: '`records` is the list the person was shown, each with its `id` and the `version` it had' }
            : typeof permanent !== 'boolean' ? { field: 'permanent', message: '`permanent` is what the person was told: true for good, false for the recycle bin' }
                : undefined;
    if (malformed) {
        return deps.error(
            `Invalid delete — ${malformed.message}`,
            VALIDATION_FAILED_STATUS,
            validationFailureDetails(validationFailure(malformed.message, [{ field: malformed.field, code: 'invalid_value', message: malformed.message }])),
        ) as ActionDispatchAnswer;
    }
    if (request.confirm !== true) {
        const details: ActionConfirmationRequiredDetails = {
            actionName: 'delete_records', objectName, confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
        };
        return answerError(428, 'ACTION_CONFIRMATION_REQUIRED', `Deleting ${records.length} record(s) of '${objectName}' carries no confirmation — nothing was deleted. Send '${AI_ACTION_CONFIRMATION_MEMBER}': true once the person approved.`, details);
    }

    // Placement: the code that places a REST request, never a copy of it.
    const named = typeof request.environmentId === 'string' && request.environmentId !== '' ? request.environmentId : undefined;
    const context: HttpProtocolContext = { request: { headers: {} }, executionContext: ec };
    try {
        await place(context, { routePath: `/data/${encodeURIComponent(objectName)}`, ...(named ? { environmentId: named } : {}) });
    } catch (err) {
        return deps.errorFromThrown(err, 500) as ActionDispatchAnswer;
    }
    if (named && !deps.isMultiTenantHost()) context.environmentId = named;
    context.environmentId ??= deps.getDefaultEnvironmentId();
    const envId = context.environmentId;

    try {
        if (!permanent && await deleteIsPermanent(deps, context, objectName)) {
            return answerError(409, 'RESOURCE_CONFLICT', 'The person was told that the recycle bin keeps these records, and now a delete would be for good. Nothing was deleted: ask them again.');
        }
    } catch (err) {
        return deps.errorFromThrown(err, 500) as ActionDispatchAnswer;
    }

    const judged: JudgedRow[] = [];
    for (const { id, version } of records) {
        if (judged.some((row) => row.status === 'failed')) {
            judged.push({ id, status: 'not_attempted' });
            continue;
        }
        try {
            const answer: any = await actionExec.callData(
                deps, context, 'delete',
                { object: objectName, id, ...(version !== undefined ? { expectedVersion: version } : {}) },
                context.dataDriver, envId, ec,
            );
            judged.push(answer?.success === false ? { id, status: 'not_removed' } : { id, status: 'deleted', ...recycledAs(answer) });
        } catch (err) {
            judged.push(judgedThrow(err, objectName, id, deps.logger));
        }
    }
    const deleted = judged.filter((row) => row.status === 'deleted').length;
    const outcome: RecordDeleteDispatchOutcome = {
        objectName,
        deleted,
        records: judged.map(({ httpStatus: _status, ...row }) => row),
    };
    if (deleted > 0) return deps.success(outcome) as ActionDispatchAnswer;
    // Nothing was deleted: a fault answers as itself, refusals that all say the
    // same answer that, and anything mixed is a conflict with what was asked.
    const fault = judged.find((row) => row.status === 'failed');
    const first = judged[0]!;
    const one = fault ?? (judged.every((row) => row.httpStatus === first.httpStatus && row.code === first.code) ? first : undefined);
    return answerError(
        one?.httpStatus ?? 409,
        one?.httpStatus !== undefined && one.code !== undefined ? one.code : 'RESOURCE_CONFLICT',
        one?.message ?? 'None of the records was deleted.',
        outcome,
    );
}

/**
 * Delete the records of a handed-off delete once the person it was asked of
 * approved it: what a pending-confirmation service
 * (`IActionConfirmationService`) that `accepts` `record_delete` calls.
 *
 * `200` with {@link RecordDeleteDispatchOutcome} when at least one record was
 * deleted; the error envelope, the outcome in `error.details`, when none was.
 * Deciding an item once is the host's: a second call finds the records gone.
 *
 * What stays the host's before it calls is `dispatchAction`'s list: resolving
 * the person's context against the placed kernel, the authentication-policy
 * gate and the environment-membership gate.
 *
 * @example
 * const answer = await dispatchRecordDelete(kernel, {
 *   executionContext, objectName: handOff.objectName, records: handOff.records,
 *   permanent: handOff.permanent, confirm: true,
 * });
 */
export async function dispatchRecordDelete(kernel: ObjectKernel, request: RecordDeleteDispatchRequest): Promise<ActionDispatchAnswer> {
    return hostDispatcherFor(kernel).dispatchHostRecordDelete(request);
}
