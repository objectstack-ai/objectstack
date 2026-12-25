// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44544] The HTTP side of a save that may be sent twice (ADR-0119 D4), for
 * the two doors that store a batch whole or not at all: `POST /batch`, and
 * `POST /data/:object/batch` with `atomic: true`.
 *
 * A caller names its save in the `Idempotency-Key` header. Where the engine
 * stores one save per key (`engineStoresSaveOnce`, discovery's
 * `idempotentBatch`), a repeat stores nothing and is answered with the ids of
 * the first save and the header {@link REPEATED_SAVE_HEADER}. ⛔ Elsewhere the
 * header is not read at all, so a client may only count on it where discovery
 * says so.
 */

import {
    engineStoresSaveOnce,
    isSaveUnitOver,
    refusedSaveRetryAfter,
    saveReceiptFor,
    SHORT_SAVE_MAX_OPERATIONS,
    storedSaveRecordsOf,
} from '@objectstack/core';
import type { SaveReceipt, StoredSaveRecord } from '@objectstack/spec/contracts';
import { applyRetryAfter, sendError } from '@objectstack/types';
import type { BatchUpdateResponse } from '@objectstack/spec/api';

/**
 * The status of a refusal by an operation of `POST /batch`, or by the work
 * between two of them, where the save runs in a short transaction. A page that read discovery before those were switched
 * on takes 404, 405 and 501 from this door as "no transactions here", and then
 * saves the records one by one, without the one that was refused. So an
 * operation is refused with 422 there. The code and the sentence stay.
 */
export function operationRefusalStatus(status: number, inShortTransaction: boolean): number {
    return inShortTransaction && (status === 404 || status === 405 || status === 501) ? 422 : status;
}

/** On the answer to a repeat, with the value `true`. */
export const REPEATED_SAVE_HEADER = 'Idempotent-Replayed';

/** 8 to 128 visible ASCII characters. */
const SAVE_KEY = /^[\x21-\x7e]{8,128}$/;

/**
 * The receipt of the save this request names. `undefined` when it names none,
 * or the engine keeps none. `'refused'` when the header is not a key, or the
 * request has no user whose key it could be: the 400 is sent.
 */
export function saveReceiptOf(
    req: { headers?: Record<string, unknown> },
    res: any,
    engine: unknown,
    context: { tenantId?: string; userId?: string } | undefined,
    content: unknown,
): SaveReceipt | undefined | 'refused' {
    if (!engineStoresSaveOnce(engine)) return undefined;
    const key = req.headers?.['idempotency-key'] ?? req.headers?.['Idempotency-Key'];
    if (key === undefined || key === null) return undefined;
    if (typeof key !== 'string' || !SAVE_KEY.test(key)) {
        sendError(res, 400, 'VALIDATION_FAILED', 'The Idempotency-Key header must be 8 to 128 visible ASCII characters, without spaces');
        return 'refused';
    }
    if (!context?.userId) {
        sendError(res, 400, 'VALIDATION_FAILED', 'An Idempotency-Key belongs to the user who saves, and this request has none. Sign in, or send it without the header');
        return 'refused';
    }
    return saveReceiptFor({ organizationId: context.tenantId, userId: context.userId }, key, content);
}

/** The most operations one save may hold: fewer where other writes wait for it. */
export function saveSizeLimit(engine: unknown, configured: number): number {
    return engineStoresSaveOnce(engine) ? Math.min(configured, SHORT_SAVE_MAX_OPERATIONS) : configured;
}

/**
 * The records of the first save, when `error` says that this one is a repeat.
 * Marks the answer. ⛔ The body names records only. Field values are not kept,
 * so a repeat never shows one the caller may no longer read.
 */
export function repeatedSave(res: any, error: unknown): readonly StoredSaveRecord[] | undefined {
    const records = storedSaveRecordsOf(error);
    if (!records) return undefined;
    if (typeof res.header === 'function') res.header(REPEATED_SAVE_HEADER, 'true');
    else res.setHeader?.(REPEATED_SAVE_HEADER, 'true');
    return records;
}

/** A repeat's answer at `POST /data/:object/batch`. */
export function repeatedBatchAnswer(
    records: readonly StoredSaveRecord[],
    operation: BatchUpdateResponse['operation'],
): BatchUpdateResponse {
    return {
        success: true,
        ...(operation ? { operation } : {}),
        total: records.length,
        succeeded: records.length,
        failed: 0,
        results: records.map(({ id }, index) => ({ id, success: true, index })),
    };
}

/**
 * `res`, for the answer to a save that failed. When the whole save was refused,
 * and not one operation, the body says after how many seconds the same request
 * may be sent again (`retryable`, `retryAfterSeconds`), where it may. Otherwise
 * it names the operation, if there is one. `inShortTransaction`: the save had
 * begun in one, so its status is {@link operationRefusalStatus}'s.
 *
 * The retry fields are added here and not where the error is made: only this
 * door knows that the refused transaction was all the request did.
 */
export function answeringFailedSave(
    res: any,
    error: unknown,
    failedOperation?: { index: number; object: string },
    inShortTransaction = false,
): any {
    const retryAfterSeconds = refusedSaveRetryAfter(error);
    const extra = isSaveUnitOver(error)
        ? retryAfterSeconds !== undefined && { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds }
        : failedOperation && { failedOperation };
    if (!extra && !inShortTransaction) return res;
    const adding = Object.create(res);
    adding.status = (code: number) => {
        res.status(operationRefusalStatus(code, inShortTransaction));
        return adding;
    };
    adding.json = (body: unknown) => {
        if (!body || typeof body !== 'object' || Array.isArray(body)) return res.json(body);
        const full = { ...body, ...extra };
        applyRetryAfter(res, full);
        return res.json(full);
    };
    return adding;
}
