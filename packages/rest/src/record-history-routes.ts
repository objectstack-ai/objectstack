// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48394] `GET {basePath}/data/:object/:id/history` — one record's changes, as
 * a caller who may read the record may see them
 * (`RecordHistoryResponseSchema`, `@objectstack/spec/api`).
 *
 * The rows come from the audit ledger, which the caller needs no right to and
 * gains none to: the read is the `audit` slot's `readRecordHistory`
 * (`@objectstack/plugin-audit`, `record-history.ts`), which fixes the object,
 * the record, the organization and the actions itself and judges every field
 * as the caller. This door decides only what a request is:
 *
 * - **The operation.** `history`, which an object derives from `get` and
 *   `enable.trackHistory: true`. The exposure gate refuses it with its 405 on
 *   an object that declares `apiMethods`; it judges no operation on one that
 *   declares none, so the read itself answers whether the object offers a
 *   history, and the door refuses with the same status and code. An object the
 *   platform ships offers none.
 * - **No row.** The record is read first exactly as `GET /data/:object/:id`
 *   reads it, so a record that is absent or that the caller cannot read answers
 *   that route's 404 and nothing else.
 * - **No stream.** A caller who may not read the activity stream
 *   (`sys_activity`) is refused 403: the history is its older part.
 * - **Closed query string.** `limit` and `cursor`; any other name is refused
 *   with the located 400, so no request can name another record.
 * - **No ledger.** A deployment without the audit plugin answers 501.
 */

import { z } from 'zod';
import type { GetDataRequest, RecordHistoryResponse } from '@objectstack/spec/api';
import {
    RECORD_HISTORY_DEFAULT_LIMIT,
    RECORD_HISTORY_MAX_CURSOR_LENGTH,
    RECORD_HISTORY_MAX_LIMIT,
} from '@objectstack/spec/api';
import { recordNotFoundError } from '@objectstack/core';
import { sendError as sendEnvelopeError, sendOk } from '@objectstack/types';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import { refuseRepeatedQueryParams } from './query-multiplicity.js';
import { readDeclaredQueryNumber } from './rest-server.js';
import { handleRouteError } from './error-response.js';
import type { DataActionRouteHost } from './data-action-routes.js';

/**
 * The closed query-parameter set of `GET {basePath}/data/:object/:id/history`.
 * **Measured**: the handler reads these two and nothing else.
 */
export const RECORD_HISTORY_PARAMS: readonly string[] = ['limit', 'cursor'];

/** The `audit` slot's history read, feature-detected: a host's slot may hold writers alone. */
interface RecordHistorySurface {
    readRecordHistory?(request: {
        object: string; id: string; limit: number; cursor?: string; context: unknown;
    }): Promise<
        | { kind: 'history'; history: RecordHistoryResponse }
        | { kind: 'not_offered' | 'no_record' | 'forbidden' | 'invalid_cursor' }
    >;
}

/** The `RestServer` members this door reads. */
export type RecordHistoryRouteHost = Pick<
    DataActionRouteHost,
    'config' | 'routeManager' | 'resolveProtocol' | 'resolveExecCtx' | 'enforceAuth' | 'enforceApiAccess' | 'resolveAuditService'
>;

/** `limit` as the read declares it: one whole number in the page bounds, or nothing. */
const LIMIT_PARAM = z.number().int().min(1).max(RECORD_HISTORY_MAX_LIMIT).optional();

const CURSOR_REFUSAL = '"cursor" is not one this read issued. Send the nextCursor of the previous page exactly as it '
    + 'was answered, or no cursor for the first page.';

/** Register the door under `basePath`. Called from `registerDataActionEndpoints`. */
export function registerRecordHistoryEndpoints(this: RecordHistoryRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');
    const dataPath = `${basePath}${this.config.crud.dataPrefix}`;

    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/:object/:id/history`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'history', context)) return;
                if (refuseUnknownQueryParams(req, res, RECORD_HISTORY_PARAMS)) return;
                if (refuseRepeatedQueryParams(req, res, RECORD_HISTORY_PARAMS)) return;
                const limit = readDeclaredQueryNumber(req.query, 'limit', LIMIT_PARAM, { emptyIsAbsent: false })
                    ?? RECORD_HISTORY_DEFAULT_LIMIT;
                const cursor: unknown = req.query?.cursor;
                if (cursor !== undefined
                    && (typeof cursor !== 'string' || cursor === '' || cursor.length > RECORD_HISTORY_MAX_CURSOR_LENGTH)) {
                    sendEnvelopeError(res, 400, 'VALIDATION_ERROR', CURSOR_REFUSAL);
                    return;
                }
                const object = String(req.params.object);
                const id = String(req.params.id);
                // The by-id read's own answer for this record, refusals included.
                await p.getData({
                    object,
                    id,
                    ...(environmentId ? { environmentId } : {}),
                    ...(context ? { context } : {}),
                } as GetDataRequest);
                const audit = (await this.resolveAuditService(environmentId, req)) as RecordHistorySurface | undefined;
                if (typeof audit?.readRecordHistory !== 'function') {
                    sendEnvelopeError(
                        res, 501, 'NOT_IMPLEMENTED',
                        'The record history read is not available on this deployment (it runs no audit plugin).',
                    );
                    return;
                }
                const answer = await audit.readRecordHistory({
                    object, id, limit, ...(cursor === undefined ? {} : { cursor }), context,
                });
                switch (answer.kind) {
                    case 'history':
                        sendOk(res, answer.history);
                        return;
                    case 'not_offered':
                        sendEnvelopeError(
                            res, 405, 'OBJECT_API_METHOD_NOT_ALLOWED',
                            `API operation 'history' is not allowed on object '${object}'`,
                            { details: { object } },
                        );
                        return;
                    case 'forbidden':
                        sendEnvelopeError(
                            res, 403, 'PERMISSION_DENIED',
                            'A record\'s history is answered to callers who may read the record activity (sys_activity).',
                            { details: { object } },
                        );
                        return;
                    case 'invalid_cursor':
                        sendEnvelopeError(res, 400, 'VALIDATION_ERROR', CURSOR_REFUSAL);
                        return;
                    default:
                        // The record went away, or out of the caller's sight, after the read above.
                        throw recordNotFoundError(object, id, context);
                }
            } catch (error: any) {
                handleRouteError(res, error, req.params?.object);
            }
        },
        metadata: {
            summary: 'One record\'s history: who changed which field, from what to what, and when',
            tags: ['data', 'history'],
        },
    });
}
