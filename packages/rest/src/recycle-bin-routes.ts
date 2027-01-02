// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30237, ADR-0148] The recycle bin's REST doors, one object at a time,
 * under the data surface, and one read across objects (#39474):
 *
 *   GET    {data}/recycle-bin                           overview (every managed object, newest first, with counts)
 *   GET    {data}/:object/recycle-bin                   list (newest first)
 *   DELETE {data}/:object/recycle-bin                   empty the object's bin
 *   POST   {data}/:object/recycle-bin/:entryId/restore  restore one entry
 *   DELETE {data}/:object/recycle-bin/:entryId          purge one entry
 *
 * Each door is a thin face over the engine's own verb (`ObjectQL.listRecycleBin`,
 * `empty`, `restore`, `purge`), called as the caller: the engine and the
 * security layer decide who may do what (ADR-0148 D5). Listing and purging are
 * the recycle-bin manager's (`manageRecycleBin`); a restore needs
 * `allowRestoreOwnDeleted` and, for an entry someone else deleted,
 * `manageRecycleBin`. Every refusal the engine or the security layer raises is
 * answered in the shared envelope at its own status and code.
 *
 * ## Why under `/data/:object`
 *
 * Every act on the bin is per object: an entry belongs to the object its
 * master row came from, `empty` takes one object per call, and the listing
 * applies field-level security on that object. So the doors sit under the
 * advertised data base, and an entry addressed under an object it does not
 * belong to is not found (the engine's `object` option). The two two-segment
 * paths (`GET` / `DELETE {data}/:object/recycle-bin`) are literals beside the
 * greedy `{data}/:object/:id`, so `rest-server.ts` registers this family
 * before the CRUD routes, as it does the data actions (`…/export`).
 *
 * ## The overview across objects (#39474)
 *
 * `GET {data}/recycle-bin` is a read only, under the maintainer's ruling on
 * #39409 item 1 (option A of analysis 7397866372): "only objects whose bin
 * the admin manages, unreadable objects omitted, field-level masking applied,
 * no purge-all". The engine builds the object set from the caller's
 * `manageRecycleBin` grants before it reads (`ObjectQL.listRecycleBinOverview`);
 * this door narrows that set by each object's API exposure (`restore`, as the
 * per-object listing gates it), so the overview serves no object the
 * per-object door would not; and it masks each snapshot row by the row's own
 * object, as the listing does. Restore, purge and empty stay per object:
 * there is no cross-object empty. `recycle-bin` is a literal beside the
 * greedy `{data}/:object`, so it is registered with this family, before the
 * CRUD routes; an object's machine name is snake_case, so no object is ever
 * named `recycle-bin`.
 *
 * ## API exposure
 *
 * Each door passes the object's `enable` gate (`enforceApiAccess`) as every
 * data door does: the listing and the restore as `restore`, the purge and the
 * empty as `purge`, the two operations the spec derives from the object's
 * `delete` primitive (`API_METHOD_DERIVATION`).
 *
 * That gate is the entry's own object's. A row of another object inside an
 * entry follows its own object's exposure, judged as `get`: the row serves a
 * record the entry names by its id, the read `GET {data}/:object/:id` performs
 * and the operation an `$expand` target is judged as. An object whose API is
 * closed, or whose `apiMethods` leave out `get`, serves no value on either
 * listing. Exposure is a property of the object, not of the caller, so it
 * holds for every caller, and where no security service is registered. An
 * object with no metadata passes, as the gate passes it.
 *
 * ## Object and field-level security on the listing
 *
 * The engine serves the snapshot unmasked (`recycle-bin/list.ts`); this door
 * masks it. An entry of a master carries rows of other objects, so each row is
 * judged by its OWN object: once that object's API exposes it (above), its
 * values are served only to a caller who may read that object by a grant, and
 * then only the fields the caller may QUERY on it (`getQueryableFields`): the
 * fields it may read minus the fields it sees masked, since a stored value is
 * the unmasked one. The question is `canReadObject` asked `byGrant`, because no
 * row scope is applied to a snapshot: a read admitted for particular records
 * only is a no, and a service that cannot answer that question leaves the `id`
 * alone. Anything but a plain yes to the object (a refused exposure, a no, no
 * answer, a throw), or no answer about its fields, and the row keeps its `id`
 * alone. A deployment that registers no security service has no field-level
 * security to apply, and the values of an exposed object are served as the
 * engine answered them. The references the delete cleared are not served: they
 * name rows and fields of other records.
 */

import { z } from 'zod';
import {
    isSummaryRecomputeRefusal,
    sendError,
    sendOk,
    sendServerFault,
    staleSummaryAnswerLines,
    validationFailure,
    validationFailureDetails,
} from '@objectstack/types';
import { isAuthzStoreUnavailableError } from '@objectstack/core';
import {
    classifiedRefusalAnswer,
    logUnexpectedRouteError,
    mapDataError,
    nestedRefusalEnvelope,
    sandboxFaultAnswer,
} from './error-response.js';
import { logError } from './log.js';
import { refuseRepeatedQueryParams } from './query-multiplicity.js';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import { apiAccessDenialFromEnable, readDeclaredQueryNumber, wiredEngineOrLoud, zodIssuesToFields, type RestServer } from './rest-server.js';
import { answerNotReady } from './not-ready-route-answer.js';

/**
 * The `RestServer` members {@link registerRecycleBinEndpoints} reads — every
 * one of them, and no other. Each is typed AS the class member, so a change
 * to a member's signature on the class is a change here too. The two
 * provider fields go as getters: the handlers read them at request time.
 */
export interface RecycleBinRouteHost {
    readonly config: RestServer['config'];
    readonly routeManager: RestServer['routeManager'];
    readonly objectQLProvider: RestServer['objectQLProvider'];
    resolveProtocol: RestServer['resolveProtocol'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    enforceAuth: RestServer['enforceAuth'];
    enforceApiAccess: RestServer['enforceApiAccess'];
    resolveSecurityService: RestServer['resolveSecurityService'];
    loadObjectItem: RestServer['loadObjectItem'];
}

/** The listing's closed query-parameter set (#7527): paging only. */
export const RECYCLE_BIN_LIST_QUERY_PARAMS: readonly string[] = ['limit', 'offset'];

/** The overview's closed query-parameter set (#39474): paging, and an optional object filter. */
export const RECYCLE_BIN_OVERVIEW_QUERY_PARAMS: readonly string[] = ['limit', 'offset', 'object'];

/** The restore, purge and empty doors take no query parameter. */
export const RECYCLE_BIN_ACT_QUERY_PARAMS: readonly string[] = [];

/** The keys a refusal of a bin act carries, forwarded to the caller as `details`. */
const REFUSAL_DETAIL_KEYS = ['entryId', 'object', 'recordId', 'field', 'fieldLabel', 'parentObject', 'parentId', 'parentEntryId', 'param'] as const;

/** One entry as the engine's listings answer it. */
interface EngineListedEntry {
    id: string;
    object: string;
    recordId: string;
    recordCount: number;
    snapshot?: { rows?: ReadonlyArray<{ object: string; id: string; values: Record<string, unknown> }> };
    deletedBy?: string;
    deletedAt?: string;
    retentionDays?: number;
    purgeAfter?: string;
}

/** What the doors call on the engine. */
interface RecycleBinEngine {
    listRecycleBin(object: string, options?: { context?: unknown; limit?: number; offset?: number }): Promise<{
        object: string;
        entries: ReadonlyArray<EngineListedEntry>;
        hasMore: boolean;
    }>;
    /** Absent on an engine older than #39474: the overview answers 501 there, the per-object doors stay served. */
    listRecycleBinOverview?(options?: {
        context?: unknown;
        limit?: number;
        offset?: number;
        object?: string;
        admit?: (object: string) => boolean | Promise<boolean>;
    }): Promise<{
        counts: ReadonlyArray<{ object: string; count: number }>;
        entries: ReadonlyArray<EngineListedEntry>;
        hasMore: boolean;
    }>;
    restore(entryId: string, options?: { context?: unknown; object?: string }): Promise<unknown>;
    purge(entryId: string, options?: { context?: unknown; object?: string }): Promise<boolean>;
    empty(object: string, options?: { context?: unknown }): Promise<number>;
    getSchema?(object: string): { fields?: Record<string, { maskingRule?: unknown }> } | undefined;
}

/**
 * The declared reading of the listing's two paging parameters, each read
 * through `readDeclaredQueryNumber` (#20139): a whole number in the engine's
 * own range (`limit` 1 to 200, the engine's `RECYCLE_BIN_LIST_MAX_LIMIT`, which
 * re-checks it; `offset` from 0), and the `400 VALIDATION_FAILED` the
 * declaration refuses otherwise. `?limit=` is refused, never read as absent:
 * the door is new, so there is no earlier answer to keep.
 */
const RECYCLE_BIN_LIST_PAGING: Readonly<Record<'limit' | 'offset', z.ZodType<number | undefined>>> = {
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).optional(),
};

/**
 * [#39474] The overview's optional `object` filter: an object's machine name.
 * Absent reads as no filter; anything else that is not a machine name
 * (`?object=`, a value with a space or an upper-case letter) is refused `400
 * VALIDATION_FAILED` naming the parameter, as the paging declarations refuse.
 */
const RECYCLE_BIN_OVERVIEW_OBJECT = z.string().regex(/^[a-z_][a-z0-9_]*$/, 'Expected an object machine name (snake_case)').optional();

function readObjectFilter(queryParams: Record<string, unknown> | undefined): string | undefined {
    const input = queryParams?.object;
    const parsed = RECYCLE_BIN_OVERVIEW_OBJECT.safeParse(input);
    if (parsed.success) return parsed.data;
    const fields = zodIssuesToFields(
        parsed.error.issues.map((issue) => ({ ...issue, path: ['object', ...issue.path] })),
        { object: input },
    );
    throw validationFailure(`Invalid \`object\` query parameter: ${fields[0]?.message ?? 'not an object name'}`, fields);
}

/**
 * A restore's answer, read off the engine's report field by field: the entry,
 * the master row's id, every row written back as `{ object, id }`, the
 * re-linked count, and, only when there is one, each reference that lost
 * a record that is gone, as `{ object, id, field }` (#47088). A receipt, never a record body (#8497): whatever else the
 * engine's report carries is not served.
 */
function restoreReceipt(report: any): Record<string, unknown> {
    const rows = Array.isArray(report?.rows) ? report.rows : [];
    const emptied = Array.isArray(report?.emptied) ? report.emptied : [];
    return {
        entryId: report?.entryId,
        object: report?.object,
        recordId: report?.recordId,
        rows: rows.map((row: any) => ({ object: row?.object, id: row?.id })),
        relinked: report?.relinked,
        ...(emptied.length > 0
            ? { emptied: emptied.map((e: any) => ({ object: e?.object, id: e?.id, field: e?.field })) }
            : {}),
    };
}

/**
 * Answer a thrown error, in the nested envelope:
 *
 *  - an unreadable authorization input (the engine or the security service
 *    could not be resolved) is the `/data` door's `503`;
 *  - a sandboxed body's fault is answered as the doors answer it, its words
 *    withheld (`sandboxFaultAnswer`);
 *  - a paging parameter its declaration refuses is `400 VALIDATION_FAILED`
 *    with `details.fields` naming it, and so is a hook's refusal under that
 *    code, with the hook's own sentence;
 *  - a refusal the engine or the security layer classified is answered at its
 *    own status and code, with the entry, row and parent it names as
 *    `details`, so a client can restore a parent entry first;
 *  - anything else is a server fault, its text withheld.
 */
function answerThrown(res: any, error: any, fault: string): void {
    if (answerNotReady(res, error)) return;
    if (isAuthzStoreUnavailableError(error)) {
        const mapped = mapDataError(error);
        logUnexpectedRouteError(error, mapped);
        const nested = nestedRefusalEnvelope(mapped);
        return sendError(res, nested.status, nested.code, nested.message);
    }
    const sandboxFault = sandboxFaultAnswer(error);
    if (sandboxFault) {
        logError('[REST] recycle-bin error:', error);
        const nested = nestedRefusalEnvelope(sandboxFault);
        return sendError(res, nested.status, nested.code, nested.message, nested.extra);
    }
    // A paging parameter its declaration refuses (`readDeclaredQueryNumber`):
    // the data surface's `400 VALIDATION_FAILED` naming the parameter. A hook
    // may refuse with the same code, and its `message` is then the sandbox's
    // wrapper: the sentence is read as a create reads it, at a create's 400.
    const invalid = validationFailureDetails(error);
    if (invalid) {
        const { message, extra } = nestedRefusalEnvelope(mapDataError(error));
        return sendError(res, 400, 'VALIDATION_FAILED', message, { ...extra, details: { fields: invalid.fields } });
    }
    const refusal = classifiedRefusalAnswer(error);
    if (!refusal) return sendServerFault(res, 500, 'INTERNAL_ERROR', fault, error);
    const nested = nestedRefusalEnvelope(refusal);
    const details: Record<string, unknown> = {};
    for (const key of REFUSAL_DETAIL_KEYS) {
        const value = error?.[key];
        if (typeof value === 'string' || typeof value === 'number') details[key] = value;
    }
    return sendError(res, nested.status, nested.code, nested.message, {
        ...nested.extra,
        ...(Object.keys(details).length > 0 ? { details } : {}),
    });
}

/**
 * Register the recycle-bin doors — `RestServer#registerRecycleBinEndpoints`'
 * body, called by that method with the server as `this`.
 */
export function registerRecycleBinEndpoints(this: RecycleBinRouteHost, basePath: string): void {
    const binPath = `${basePath}${this.config.crud.dataPrefix}/:object/recycle-bin`;
    const isScoped = basePath.includes('/environments/:environmentId');

    const resolveEngine = async (environmentId: string | undefined, req: any): Promise<RecycleBinEngine | undefined> => {
        const ql = await wiredEngineOrLoud(
            Boolean(this.objectQLProvider),
            async () => this.objectQLProvider!(await this.resolveRequestEnvironmentId(environmentId, req)),
        ) as Partial<RecycleBinEngine> | undefined;
        if (!ql || typeof ql.listRecycleBin !== 'function' || typeof ql.restore !== 'function'
            || typeof ql.purge !== 'function' || typeof ql.empty !== 'function') return undefined;
        return ql as RecycleBinEngine;
    };
    const noBin = (res: any) => sendError(res, 501, 'NOT_IMPLEMENTED', 'The recycle bin is not available on this deployment');

    /**
     * Whether `object`, not the entry's own, exposes `get` on the API, so that
     * its rows inside an entry may carry values at all. An object with no
     * metadata passes, as `enforceApiAccess` passes it; a throw is a no.
     */
    const exposesRows = async (
        p: Awaited<ReturnType<RecycleBinRouteHost['resolveProtocol']>>,
        environmentId: string | undefined,
        object: string,
    ): Promise<boolean> => {
        try {
            const obj = await this.loadObjectItem(p, environmentId, object);
            return !obj || !apiAccessDenialFromEnable(obj.enable, object, 'get');
        } catch {
            return false;
        }
    };

    /**
     * The fields of `object` whose stored values the caller may see: those it
     * may query on, of an object it may read by a grant. `null` means no
     * security applies (no security service is registered); `undefined` means
     * the object is not a plain yes for this caller, or no field answer came,
     * and the row keeps its `id` alone. The service answers yes for the
     * system. The object's API exposure is a separate question, asked first
     * ({@link exposesRows}).
     */
    const servedFieldsOf = async (
        security: Awaited<ReturnType<RecycleBinRouteHost['resolveSecurityService']>>,
        engine: RecycleBinEngine,
        object: string,
        context: unknown,
    ): Promise<ReadonlySet<string> | null | undefined> => {
        if (!security) return null;
        try {
            // No row scope is applied to a snapshot, so the contract's question
            // is the by-grant one. A service without `canReadObject` cannot
            // answer it, and an `explain` yes is never read as a yes to it.
            if (typeof security.canReadObject !== 'function') return undefined;
            const reads = await security.canReadObject(object, context as any, { byGrant: true });
            if (reads !== true) return undefined;
            if (typeof security.getQueryableFields === 'function') {
                const queryable = await security.getQueryableFields(object, context as any);
                return Array.isArray(queryable) ? new Set(queryable) : undefined;
            }
            if (typeof security.getReadableFields !== 'function') return undefined;
            const readable = await security.getReadableFields(object, context as any);
            if (!Array.isArray(readable)) return undefined;
            // An older service that cannot say for whom a mask is lifted: every
            // field that declares a `maskingRule` is withheld, whoever asks.
            const fields = engine.getSchema?.(object)?.fields ?? {};
            return new Set(readable.filter((name) => fields[name]?.maskingRule == null));
        } catch {
            return undefined;
        }
    };

    /**
     * The entries as the listings serve them: each snapshot row keeps its
     * `id`, and only the values the caller may see on the ROW's own object.
     * A row of another object than the entry's is first asked for its object's
     * API exposure ({@link exposesRows}); the entry's own object has passed the
     * listing's `restore` gate. Then the caller's fields
     * ({@link servedFieldsOf}). Each question is asked once per object per
     * request. The references the delete cleared are not served.
     */
    const servedEntries = async (
        p: Awaited<ReturnType<RecycleBinRouteHost['resolveProtocol']>>,
        environmentId: string | undefined,
        req: any,
        engine: RecycleBinEngine,
        listed: ReadonlyArray<EngineListedEntry>,
        context: unknown,
    ) => {
        const security = await this.resolveSecurityService(environmentId, req);
        const exposed = new Map<string, boolean>();
        const served = new Map<string, ReadonlySet<string> | null | undefined>();
        /** Keyed apart: one object may head an entry and be a detail in another. */
        const fieldsOfRow = async (entryObject: string, object: string) => {
            if (object !== entryObject) {
                if (!exposed.has(object)) exposed.set(object, await exposesRows(p, environmentId, object));
                if (!exposed.get(object)) return undefined;
            }
            if (!served.has(object)) served.set(object, await servedFieldsOf(security, engine, object, context));
            return served.get(object);
        };
        const entries = [];
        for (const entry of listed) {
            const rows = [];
            for (const row of entry.snapshot?.rows ?? []) {
                const fields = await fieldsOfRow(entry.object, row.object);
                const values: Record<string, unknown> = {};
                for (const [name, value] of Object.entries(row.values ?? {})) {
                    if (fields === null || fields?.has(name)) values[name] = value;
                }
                values.id = row.id;
                rows.push({ object: row.object, id: row.id, values });
            }
            entries.push({
                id: entry.id,
                object: entry.object,
                recordId: entry.recordId,
                recordCount: entry.recordCount,
                deletedBy: entry.deletedBy ?? null,
                deletedAt: entry.deletedAt ?? null,
                retentionDays: entry.retentionDays ?? null,
                purgeAfter: entry.purgeAfter ?? null,
                rows,
            });
        }
        return entries;
    };

    /** The paging parameters of a listing, each read by its declaration. */
    const readPaging = (req: any): { limit?: number; offset?: number } => {
        const paging: { limit?: number; offset?: number } = {};
        for (const param of ['limit', 'offset'] as const) {
            const value = readDeclaredQueryNumber(req.query, param, RECYCLE_BIN_LIST_PAGING[param], { emptyIsAbsent: false });
            if (value !== undefined) paging[param] = value;
        }
        return paging;
    };

    // [#39474] GET {data}/recycle-bin — one page across every object whose bin
    // the caller manages, with each object's count. A literal beside the
    // greedy `{data}/:object`: registered here, ahead of the CRUD routes.
    this.routeManager.register({
        method: 'GET',
        path: `${basePath}${this.config.crud.dataPrefix}/recycle-bin`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (refuseUnknownQueryParams(req, res, RECYCLE_BIN_OVERVIEW_QUERY_PARAMS)) return;
                if (refuseRepeatedQueryParams(req, res, RECYCLE_BIN_OVERVIEW_QUERY_PARAMS)) return;
                const paging = readPaging(req);
                const objectFilter = readObjectFilter(req.query);
                const engine = await resolveEngine(environmentId, req);
                if (!engine || typeof engine.listRecycleBinOverview !== 'function') return noBin(res);
                // The per-object listing's exposure gate, asked per object of
                // the engine's set: an object hidden from the API, or whose
                // `apiMethods` leave out `restore`, is left out here too. An
                // object with no metadata passes, as the gate passes it.
                const admit = async (object: string): Promise<boolean> => {
                    const obj = await this.loadObjectItem(p, environmentId, object);
                    return !obj || !apiAccessDenialFromEnable(obj.enable, object, 'restore');
                };
                const page = await engine.listRecycleBinOverview({
                    context,
                    ...paging,
                    ...(objectFilter !== undefined ? { object: objectFilter } : {}),
                    admit,
                });
                const entries = await servedEntries(p, environmentId, req, engine, page.entries, context);
                const counts = page.counts.map(({ object, count }) => ({ object, count }));
                return sendOk(res, { counts, entries, hasMore: page.hasMore });
            } catch (error) {
                return answerThrown(res, error, 'Listing the recycle bin failed');
            }
        },
        metadata: {
            summary: 'List the recycle-bin entries of every object whose bin the caller manages, newest first, with per-object counts',
            tags: ['data', 'recycle-bin'],
        },
    });

    // GET {data}/:object/recycle-bin — one page of the object's entries.
    this.routeManager.register({
        method: 'GET',
        path: binPath,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (refuseUnknownQueryParams(req, res, RECYCLE_BIN_LIST_QUERY_PARAMS)) return;
                if (refuseRepeatedQueryParams(req, res, RECYCLE_BIN_LIST_QUERY_PARAMS)) return;
                const paging = readPaging(req);
                if (await this.enforceApiAccess(req, res, p, environmentId, 'restore', context)) return;
                const object = String(req.params.object);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return noBin(res);
                const page = await engine.listRecycleBin(object, { context, ...paging });
                const entries = await servedEntries(p, environmentId, req, engine, page.entries, context);
                return sendOk(res, { object: page.object, entries, hasMore: page.hasMore });
            } catch (error) {
                return answerThrown(res, error, 'Listing the recycle bin failed');
            }
        },
        metadata: { summary: 'List the recycle-bin entries of an object, newest first (recycle-bin managers)', tags: ['data', 'recycle-bin'] },
    });

    // DELETE {data}/:object/recycle-bin — remove every entry of the object.
    this.routeManager.register({
        method: 'DELETE',
        path: binPath,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (refuseUnknownQueryParams(req, res, RECYCLE_BIN_ACT_QUERY_PARAMS)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'purge', context)) return;
                const object = String(req.params.object);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return noBin(res);
                const removed = await engine.empty(object, { context });
                return sendOk(res, { object, removed });
            } catch (error) {
                return answerThrown(res, error, 'Emptying the recycle bin failed');
            }
        },
        metadata: { summary: 'Empty the recycle bin of an object: purge every entry the caller\'s organization holds', tags: ['data', 'recycle-bin'] },
    });

    // POST {data}/:object/recycle-bin/:entryId/restore — write one entry back.
    this.routeManager.register({
        method: 'POST',
        path: `${binPath}/:entryId/restore`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (refuseUnknownQueryParams(req, res, RECYCLE_BIN_ACT_QUERY_PARAMS)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'restore', context)) return;
                const object = String(req.params.object);
                const entryId = String(req.params.entryId);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return noBin(res);
                const restored = await engine.restore(entryId, { context, object });
                if (restored == null) {
                    return sendError(res, 404, 'RECORD_NOT_FOUND', `No recycle-bin entry '${entryId}' of '${object}' is visible to you`, {
                        details: { object, entryId },
                    });
                }
                return sendOk(res, restoreReceipt(restored));
            } catch (error) {
                // [#28661] The rows came back and only a roll-up could not
                // recompute after them: the restore's own answer, never a 500.
                const written = isSummaryRecomputeRefusal(error) ? (error as { written?: unknown }).written : undefined;
                if (written !== null && typeof written === 'object') {
                    for (const line of staleSummaryAnswerLines(error as any, req.params?.object)) logError(`[REST] ${line}`);
                    return sendOk(res, restoreReceipt(written));
                }
                return answerThrown(res, error, 'Restoring the recycle-bin entry failed');
            }
        },
        metadata: { summary: 'Restore one recycle-bin entry: write its records back under their original ids', tags: ['data', 'recycle-bin'] },
    });

    // DELETE {data}/:object/recycle-bin/:entryId — purge one entry.
    this.routeManager.register({
        method: 'DELETE',
        path: `${binPath}/:entryId`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (refuseUnknownQueryParams(req, res, RECYCLE_BIN_ACT_QUERY_PARAMS)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'purge', context)) return;
                const object = String(req.params.object);
                const entryId = String(req.params.entryId);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return noBin(res);
                const purged = await engine.purge(entryId, { context, object });
                if (!purged) {
                    return sendError(res, 404, 'RECORD_NOT_FOUND', `No recycle-bin entry '${entryId}' of '${object}' is visible to you`, {
                        details: { object, entryId },
                    });
                }
                return sendOk(res, { object, entryId, purged: true });
            } catch (error) {
                return answerThrown(res, error, 'Purging the recycle-bin entry failed');
            }
        },
        metadata: { summary: 'Purge one recycle-bin entry: its records can no longer be restored', tags: ['data', 'recycle-bin'] },
    });
}
