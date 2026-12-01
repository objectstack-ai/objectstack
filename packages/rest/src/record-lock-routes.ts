// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D9] The data family's two doors onto the one lock read the data
 * layer owns:
 *
 *  - `GET  {basePath}/data/:object/:id/lock` — one record's lock
 *    (`RecordLockSchema`, `@objectstack/spec/api`);
 *  - `POST {basePath}/data/:object/locks` — a page of records' locks, body
 *    `{ recordIds }` (`GetRecordLocksRequestSchema` → `GetRecordLocksResponseSchema`).
 *
 * Each answers `{ locked, lockSource?, lockReason? }` for a record the caller
 * can read: the engine's closed-state judgement and, where the approvals plugin
 * binds its lock, the approvals judgement, composed by the engine
 * (`@objectstack/objectql` `record-lock-read.ts`). Neither door judges anything
 * itself: readability, the producers and the order between them are the
 * engine's, reached through the data protocol (`getRecordLock` /
 * `getRecordLocks`, `@objectstack/metadata-protocol`).
 *
 * - **No row.** One record the caller cannot read, or that does not exist,
 *   answers the by-id read's own `404 RECORD_NOT_FOUND` (localized, so the
 *   answer says it varies by `Accept-Language`); in a page, that entry answers
 *   `locked: null`, told apart by nothing.
 * - **No read.** A protocol or engine without the read answers
 *   `501 NOT_IMPLEMENTED`, never "unlocked".
 * - **Closed query strings.** Neither door reads `req.query`: any name is
 *   refused with the located 400, never dropped.
 *
 * The approvals-family doors (`/approvals/records/:object/:id/lock`,
 * `/approvals/records/:object/locks`) are a different read and stay as they
 * are (`approvals-routes.ts`).
 *
 * A new module rather than more of `data-action-routes.ts` (over 1,000 lines):
 * registered from there, so `rest-server.ts` does not move.
 */

import { RECORD_LOCKS_MAX_RECORD_IDS, type RecordLock } from '@objectstack/spec/api';
import { recordNotFoundError } from '@objectstack/core';
import { answerVariesByLanguage, LOCALIZED_ANSWER_VARY, sendError as sendEnvelopeError, sendOk } from '@objectstack/types';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import { logUnexpectedRouteError, mapDataError } from './error-response.js';
import type { DataActionRouteHost } from './data-action-routes.js';

/**
 * The closed query-parameter set of `GET {basePath}/data/:object/:id/lock`:
 * EMPTY. **Measured**: the object and the record are path parameters and the
 * caller comes from the session; nothing is read from the query string.
 */
export const RECORD_LOCK_PARAMS: readonly string[] = [];

/**
 * The closed query-parameter set of `POST {basePath}/data/:object/locks`:
 * EMPTY. **Measured**: the object is the path, the ids are the body.
 */
export const RECORD_LOCKS_PARAMS: readonly string[] = [];

/** The body keys `POST {basePath}/data/:object/locks` reads: `recordIds` alone. */
const RECORD_LOCKS_BODY_KEYS: readonly string[] = ['recordIds'];

/** The data protocol's lock read, feature-detected: `RestProtocol` does not declare it. */
interface RecordLockProtocol {
    getRecordLock?(request: { object: string; id: string; environmentId?: string; context?: unknown }): Promise<RecordLock | null | undefined>;
    getRecordLocks?(request: { object: string; recordIds: readonly string[]; environmentId?: string; context?: unknown }): Promise<Array<RecordLock | null> | undefined>;
}

/** The `RestServer` members these doors read. */
export type RecordLockRouteHost = Pick<
    DataActionRouteHost,
    'config' | 'routeManager' | 'resolveProtocol' | 'resolveExecCtx' | 'enforceAuth' | 'enforceApiAccess'
>;

/**
 * Read the body of `POST {basePath}/data/:object/locks`: the ids, or the
 * sentence that refuses the request. Every shape is refused whole, never
 * trimmed: a body key the door does not read, a `recordIds` that is not a list
 * of non-empty strings, an empty list and one over
 * {@link RECORD_LOCKS_MAX_RECORD_IDS}.
 */
export function readDataRecordLocksBody(body: unknown): { recordIds: string[] } | { refusal: string } {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return { refusal: 'The request body must be a JSON object of the form {"recordIds": ["<id>", ...]}.' };
    }
    const unknown = Object.keys(body).filter((key) => !RECORD_LOCKS_BODY_KEYS.includes(key));
    if (unknown.length > 0) {
        return {
            refusal: `Unknown body field${unknown.length > 1 ? 's' : ''} ${unknown.map((key) => `"${key}"`).join(', ')}: `
                + 'this request reads "recordIds" alone. Nothing was read.',
        };
    }
    const ids = (body as { recordIds?: unknown }).recordIds;
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || id.trim() === '')) {
        return { refusal: '"recordIds" must be a list of record ids, each a non-empty string.' };
    }
    if (ids.length === 0) {
        return { refusal: '"recordIds" names no record; send at least one id.' };
    }
    if (ids.length > RECORD_LOCKS_MAX_RECORD_IDS) {
        return {
            refusal: `"recordIds" carries ${ids.length} ids; one request carries at most `
                + `${RECORD_LOCKS_MAX_RECORD_IDS}. Send the rest in another request. Nothing was read.`,
        };
    }
    return { recordIds: (ids as string[]).map((id) => id.trim()) };
}

/**
 * What the doors serve of one answer: built field by field, so nothing the
 * engine might add (a field, a value, a request id) is ever served.
 */
export function recordLockAnswer(lock: RecordLock): RecordLock {
    if (lock.locked !== true) return { locked: false };
    return { locked: true, lockSource: lock.lockSource, lockReason: lock.lockReason };
}

function notImplemented(res: any): void {
    sendEnvelopeError(
        res, 501, 'NOT_IMPLEMENTED',
        'The record lock read is not available on this deployment (its data engine has no getRecordLock / getRecordLocks).',
    );
}

/** Register both doors under `basePath`. Called from `registerDataActionEndpoints`. */
export function registerRecordLockEndpoints(this: RecordLockRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');
    const dataPath = `${basePath}${this.config.crud.dataPrefix}`;

    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/:object/:id/lock`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'get', context)) return;
                if (refuseUnknownQueryParams(req, res, RECORD_LOCK_PARAMS)) return;
                const read = (p as RecordLockProtocol).getRecordLock;
                if (typeof read !== 'function') return notImplemented(res);
                const object = String(req.params.object);
                const id = String(req.params.id);
                const lock = await read.call(p, {
                    object,
                    id,
                    ...(environmentId ? { environmentId } : {}),
                    ...(context ? { context } : {}),
                });
                if (lock === undefined) return notImplemented(res);
                // Unreadable or missing: the by-id read's own no-row answer.
                if (lock === null) throw recordNotFoundError(object, id, context);
                sendOk(res, recordLockAnswer(lock));
            } catch (error: any) {
                const mapped = mapDataError(error, req.params?.object);
                logUnexpectedRouteError(error, mapped);
                if (answerVariesByLanguage(mapped.body)) res.header('Vary', [LOCALIZED_ANSWER_VARY]);
                res.status(mapped.status).json(mapped.body);
            }
        },
        metadata: {
            summary: 'Whether a record is locked, and by which lock (closed state or approval)',
            tags: ['data', 'lock'],
        },
    });

    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/:object/locks`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'list', context)) return;
                if (refuseUnknownQueryParams(req, res, RECORD_LOCKS_PARAMS)) return;
                const body = readDataRecordLocksBody(req.body);
                if ('refusal' in body) {
                    sendEnvelopeError(res, 400, 'VALIDATION_ERROR', body.refusal);
                    return;
                }
                const read = (p as RecordLockProtocol).getRecordLocks;
                if (typeof read !== 'function') return notImplemented(res);
                const object = String(req.params.object);
                const answers = await read.call(p, {
                    object,
                    recordIds: body.recordIds,
                    ...(environmentId ? { environmentId } : {}),
                    ...(context ? { context } : {}),
                });
                if (answers === undefined) return notImplemented(res);
                sendOk(res, {
                    records: body.recordIds.map((recordId, index) => {
                        const answer = answers[index];
                        return answer ? { recordId, ...recordLockAnswer(answer) } : { recordId, locked: null };
                    }),
                });
            } catch (error: any) {
                const mapped = mapDataError(error, req.params?.object);
                logUnexpectedRouteError(error, mapped);
                if (answerVariesByLanguage(mapped.body)) res.header('Vary', [LOCALIZED_ANSWER_VARY]);
                res.status(mapped.status).json(mapped.body);
            }
        },
        metadata: {
            summary: 'Whether each of a page of records is locked, and by which lock',
            tags: ['data', 'lock'],
        },
    });
}
