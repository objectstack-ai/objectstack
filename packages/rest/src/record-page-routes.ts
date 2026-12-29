// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27627] `POST {basePath}/data/:object/:id/page` — the record page payload
 * (`RecordPageRequestSchema` → `RecordPageResponseSchema`, `@objectstack/spec/api`).
 *
 * One request answers what a record page asked of the server in up to three
 * serial stages when it opened. Every part is the answer of the read it
 * replaces, asked as the same caller through the same call, and the route adds
 * no judgement of its own (the part-to-read table is the spec module's header):
 * the record is `getData` after the object-exposure gate, and its refusal is
 * the whole answer, before any other part is asked; a related list is
 * `findData` with `count` after the child's own exposure gate, filtered by the
 * parent condition this route composes AND the list's declared scope; then
 * `getRecordFieldAccess`, the security service's `explain` and the approval
 * service's `listRequests` / `getRequest` / `getRecordLock`. [#38995] The
 * `dataLock` part is the data protocol's own `getRecordLock`, served through
 * the `GET /data/:object/:id/lock` door's projection (`recordLockAnswer`), so
 * the page learns a closed record without a second request. [#28470] A
 * related list's `expand` is that list read's own `$expand`; the record's
 * streams — `discussion`, `activity`, `attachments` — are `findData` over
 * `sys_comment` (then `sys_comment_reaction`), `sys_activity` and
 * `sys_attachment`, each after that object's own exposure gate, scoped to this
 * record and ordered as the spec module's stream table spells it. [#28737]
 * The `timeline` part is the size of the record's 动态 stream: a `findData`
 * count (`limit: 0`, `count: true`) of each source the request names, over
 * the same objects behind the same gates, as the spec's timeline table spells
 * it — so the count is of rows the caller could read, and of no other. Object
 * permissions, row-level security, sharing and field-level security are
 * therefore whatever those calls apply, by construction.
 *
 * The page names the lists (which ones it draws is its own derivation); this
 * route never derives one. It owns the meaning of an entry: the child field
 * must be a relationship that points at this object, or the request is refused.
 * The closed query-parameter set is empty (AGENTS.md, Route & surface
 * ownership 5), and the body is parsed strictly.
 */

import {
    RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES,
    RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES,
    RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE,
    RecordPageRequestSchema,
    zodIssuesToFields,
    type GetDataRequest,
    type FindDataRequest,
    type RecordLock,
    type RecordPageExplainOperation,
    type RecordPageExplainVerdict,
    type RecordPageRequest,
} from '@objectstack/spec/api';
import { isMultiValueField, parseFilterAST, referenceTargetOf } from '@objectstack/spec/data';
import { measureServerTiming } from '@objectstack/observability';
import {
    answerVariesByLanguage,
    applyRetryAfter,
    LOCALIZED_ANSWER_VARY,
    planQueryReadWindow,
    resolveQueryReadLimits,
    sendError,
    sendOk,
} from '@objectstack/types';
import { recordNotFoundError } from '@objectstack/core';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import { recordLockPayload } from './approvals-routes.js';
import { recordLockAnswer } from './record-lock-routes.js';
import { logUnexpectedRouteError, mapDataError, nestedRefusalEnvelope } from './error-response.js';
import type { ServerScopedDataRequest } from './data-action-routes.js';
import { apiAccessDenialFromEnable, type RestServer } from './rest-server.js';

/** The closed query-parameter set of `POST {basePath}/data/:object/:id/page`: EMPTY. */
export const RECORD_PAGE_PARAMS: readonly string[] = [];

/** [#42434] A part of the record page payload that is read on its own. */
export type RecordPagePart =
    | 'record' | 'related' | 'fieldAccess' | 'explain' | 'approvals' | 'dataLock' | 'readBasis'
    | 'discussion' | 'activity' | 'attachments' | 'timeline';

/**
 * [#42434] The `Server-Timing` member each part's read records, when the
 * request's timing is collected (`OS_SERVER_TIMING`, or an admin's
 * `X-OS-Debug-Timing`): one per part asked, so a slow page's reading names the
 * part that held it rather than one total. The disclosure gate is the
 * collector's own; this route adds no member a caller could not already see
 * as the total.
 */
export const RECORD_PAGE_TIMING: Readonly<Record<RecordPagePart, { name: string; desc: string }>> = {
    record: { name: 'page-record', desc: 'Record page: record read' },
    related: { name: 'page-related', desc: 'Record page: related lists' },
    fieldAccess: { name: 'page-field-access', desc: 'Record page: field access' },
    explain: { name: 'page-explain', desc: 'Record page: access verdicts' },
    approvals: { name: 'page-approvals', desc: 'Record page: approvals' },
    dataLock: { name: 'page-data-lock', desc: 'Record page: data lock' },
    readBasis: { name: 'page-read-basis', desc: 'Record page: read basis' },
    discussion: { name: 'page-discussion', desc: 'Record page: discussion' },
    activity: { name: 'page-activity', desc: 'Record page: activity' },
    attachments: { name: 'page-attachments', desc: 'Record page: attachments' },
    timeline: { name: 'page-timeline', desc: 'Record page: timeline count' },
};

/** [#38995] The `dataLock` part's refusal on a protocol without the lock read: the lock door's own `501`. */
const DATA_LOCK_NOT_IMPLEMENTED = {
    code: 'NOT_IMPLEMENTED',
    status: 501,
    message: 'The record lock read is not available on this deployment (its data engine has no getRecordLock / getRecordLocks).',
} as const;

/** [#28470] The objects the record's stream parts read. */
const COMMENT_OBJECT = 'sys_comment';
const COMMENT_REACTION_OBJECT = 'sys_comment_reaction';
const ACTIVITY_OBJECT = 'sys_activity';
const ATTACHMENT_OBJECT = 'sys_attachment';
/**
 * [#39271] The order the discussion's reads page in: `created_at`, then `id`,
 * so rows that share a timestamp keep one order across pages and a page
 * boundary between them neither repeats nor skips a row.
 */
const DISCUSSION_ORDER = [{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }] as const;
/**
 * [#39297] The most comment ids one reaction read binds in its
 * `comment_id $in`. A thread is read whole, so its id list is as long as the
 * thread, and SQL databases cap what one statement may carry: Oracle refuses
 * an IN list of more than 1,000 expressions (ORA-01795) and SQL Server a
 * request of more than 2,100 parameters. The read's statement binds more than
 * the list (the tenant scope, row-level security and sharing predicates, the
 * page window), so the chunk is half of Oracle's cap: well inside it, and
 * leaving SQL Server over 1,500 parameters for the rest of the statement.
 */
export const REACTION_READ_CHUNK_SIZE = 500;
let reactionReadChunkSize = REACTION_READ_CHUNK_SIZE;

/**
 * [#39297] Shrink the reaction read's id chunk so a test can put a thread's
 * comments across chunk boundaries. ⛔ Test seam only: production code never
 * calls it, and it is deliberately NOT re-exported from the package entry.
 * Returns a restore function for `afterEach`.
 */
export function setReactionReadChunkSizeForTests(size: number): () => void {
    if (!Number.isInteger(size) || size <= 0) throw new Error(`reaction read chunk size must be a positive integer; got ${size}`);
    const previous = reactionReadChunkSize;
    reactionReadChunkSize = size;
    return () => {
        reactionReadChunkSize = previous;
    };
}

/** [#39297] A `created_at` as an instant, when it reads as one. */
function instantOf(value: unknown): number | undefined {
    const time = value instanceof Date ? value.getTime()
        : typeof value === 'number' ? value
            : typeof value === 'string' ? Date.parse(value)
                : Number.NaN;
    return Number.isFinite(time) ? time : undefined;
}

/** [#39297] Ascending order of two plain column values: numbers by value, anything else by its text. */
function compareValues(a: unknown, b: unknown): number {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    const left = String(a ?? '');
    const right = String(b ?? '');
    return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * [#39297] {@link DISCUSSION_ORDER} in memory: `created_at` as an instant,
 * then `id`. It merges the reaction chunks, each already in that order as the
 * database answered it, into the one oldest-first order of the spec.
 */
function compareDiscussionOrder(a: any, b: any): number {
    const left = instantOf(a?.created_at);
    const right = instantOf(b?.created_at);
    const byTime = left !== undefined && right !== undefined ? left - right : compareValues(a?.created_at, b?.created_at);
    return byTime !== 0 ? byTime : compareValues(a?.id, b?.id);
}
/** [#28737] The record's field changes the timeline counts: the ledger's own object. */
const AUDIT_LOG_OBJECT = 'sys_audit_log';
/** [#28737] The ledger's write actions — the entries the 动态 stream draws as field changes. */
const FIELD_CHANGE_ACTIONS = ['create', 'update', 'delete'];

/**
 * A `$expand` list spelled as the relation map the QueryAST declares, as the
 * list read's normalizer lowers `$expand=a,b` (`{ a: { object: 'a' } }`): the
 * same map, so a part's rows expand exactly as that read's rows do (#28470).
 */
function relationMap(fields: readonly string[]): Record<string, { object: string }> {
    return Object.fromEntries(fields.map((rel): [string, { object: string }] => [rel, { object: rel }]));
}

/**
 * The `RestServer` members {@link registerRecordPageEndpoints} reads — every
 * one of them, and no other (`data-action-routes.ts`' header carries why each
 * entry is shaped the way it is). `approvalsServiceProvider` is a getter: it is
 * read at request time and the server may assign it after registration.
 */
export interface RecordPageRouteHost {
    readonly config: RestServer['config'];
    readonly routeManager: RestServer['routeManager'];
    readonly approvalsServiceProvider: ((environmentId?: string) => Promise<any | undefined>) | undefined;
    resolveProtocol: RestServer['resolveProtocol'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    enforceAuth: RestServer['enforceAuth'];
    enforceApiAccess: RestServer['enforceApiAccess'];
    resolveSecurityService: RestServer['resolveSecurityService'];
    /** The object's metadata item as the exposure gate reads it, or `undefined`. */
    loadObjectItem: (p: any, environmentId: string | undefined, name: string) => Promise<any | undefined>;
}

/** A part's refusal, as the replaced read answers it. */
interface PartRefusal {
    code: string;
    status: number;
    message: string;
}

/** The data door's own classification of a thrown error, as a part refusal. */
function refusalOf(error: unknown, object: string): PartRefusal {
    const mapped = mapDataError(error, object);
    logUnexpectedRouteError(error, mapped);
    const nested = nestedRefusalEnvelope(mapped);
    return { code: nested.code, status: nested.status, message: nested.message };
}

/**
 * [#41787] A decision's verdict (`RecordPageExplainVerdictSchema`): its bottom
 * line and record verdict as the decision carries them, and on a `transfer`
 * whether a layer's record attribution reports a queue claim — the one fact of
 * the trace a record page acts on. An answer that is not a decision (a service
 * answering nothing) is passed on as it came, as the whole form passes it.
 */
function explainVerdictOf(decision: unknown, asked: RecordPageExplainOperation): unknown {
    if (!decision || typeof decision !== 'object') return decision;
    const d = decision as {
        allowed: boolean;
        object: string;
        operation: RecordPageExplainVerdict['operation'];
        record?: RecordPageExplainVerdict['record'];
        layers?: ReadonlyArray<{ record?: { rules?: ReadonlyArray<{ kind?: unknown; effect?: unknown }> } }>;
    };
    const verdict: RecordPageExplainVerdict = { allowed: d.allowed, object: d.object, operation: d.operation };
    if (d.record !== undefined) {
        const { recordId, visible, decidedBy } = d.record;
        verdict.record = { recordId, visible, ...(decidedBy !== undefined ? { decidedBy } : {}) };
    }
    // Keyed on the operation the page asked, not the one the decision echoes.
    if (asked === 'transfer') {
        verdict.queueClaim = (d.layers ?? []).some((layer) =>
            (layer?.record?.rules ?? []).some((rule) => rule?.kind === 'queue_claim' && rule.effect === 'admits'));
    }
    return verdict;
}

/** A field definition by name, from either served shape of an object's `fields`. */
function fieldDefOf(item: any, name: string): any | undefined {
    const fields = item?.fields;
    if (Array.isArray(fields)) return fields.find((f: any) => f?.name === name);
    if (fields && typeof fields === 'object') {
        return Object.prototype.hasOwnProperty.call(fields, name) ? fields[name] : undefined;
    }
    return undefined;
}

/**
 * [#29946] The object a related list's field points back at, by the spec's ONE
 * arbiter of a field's target ({@link referenceTargetOf}): the reference value
 * types (`lookup`, `master_detail`, `user`, `tree`), with a `user` field's
 * target fixed to `sys_user` by its type whatever its carrier spells. It is the
 * judgement the engine's own reads ask (`$expand`, the referential delete
 * walk), so the related list's row query (`{ [field]: id }`) and this check
 * cannot disagree about which fields relate a child to its parent.
 *
 * 18.3.0 kept a private `lookup`/`master_detail` list here and read `reference`
 * raw, so a related list on `sys_user` keyed by a `user` field (an owner, an
 * assignee) was a 400 `invalid_relationship` the row query would have answered.
 *
 * A carrier no reader can read (an object- or array-valued `reference` that
 * never went through parse) throws in the arbiter; here it is simply not a
 * relationship to this object, the located 400 it was before.
 */
function referenceOf(def: unknown): string | undefined {
    try {
        return referenceTargetOf(def);
    } catch {
        return undefined;
    }
}

/**
 * Register the record page payload route — called by
 * `RestServer#registerRecordPageEndpoints` with a {@link RecordPageRouteHost}
 * as `this`.
 */
export function registerRecordPageEndpoints(this: RecordPageRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');
    const dataPath = `${basePath}${this.config.crud.dataPrefix}`;

    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/:object/:id/page`,
        handler: async (req: any, res: any) => {
            const object = String(req.params?.object ?? '');
            const id = String(req.params?.id ?? '');
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'get', context)) return;
                if (refuseUnknownQueryParams(req, res, RECORD_PAGE_PARAMS)) return;

                const rawBody = req.body ?? {};
                const parsed = (RecordPageRequestSchema as any).safeParse(rawBody);
                if (!parsed.success) {
                    sendError(res, 400, 'VALIDATION_FAILED', 'Invalid record page request', {
                        details: { object, fields: zodIssuesToFields(parsed.error?.issues, rawBody) },
                    });
                    return;
                }
                const body = parsed.data as RecordPageRequest;
                const scope = {
                    ...(environmentId ? { environmentId } : {}),
                    ...(context ? { context } : {}),
                };

                // Each related entry must name a relationship of the child that
                // points at THIS object, and a declared filter must be one the
                // list read's own lowering (`parseFilterAST`) takes. Judged
                // before anything is read, so a malformed entry refuses the
                // request without a single read. An entry whose child the
                // caller may not reach through the API is not judged on its
                // field: its read below answers that refusal.
                const related = body.related ?? [];
                // [#28470] The stream objects' items too, for their exposure
                // gates — read in the same metadata wave as the children's.
                // [#28737] And the timeline's sources, each object read once.
                const streamObjects = [...new Set([
                    ...(body.discussion ? [COMMENT_OBJECT, COMMENT_REACTION_OBJECT] : []),
                    ...(body.activity ? [ACTIVITY_OBJECT] : []),
                    ...(body.attachments ? [ATTACHMENT_OBJECT] : []),
                    ...(body.timeline?.discussion ? [COMMENT_OBJECT] : []),
                    ...(body.timeline?.activity ? [ACTIVITY_OBJECT] : []),
                    ...(body.timeline?.fieldChanges ? [AUDIT_LOG_OBJECT] : []),
                ])];
                const [childItems, streamItemList] = await measureServerTiming('meta', () => Promise.all([
                    Promise.all(related.map((entry) => this.loadObjectItem(p, environmentId, entry.object))),
                    Promise.all(streamObjects.map((name) => this.loadObjectItem(p, environmentId, name))),
                ]), 'Metadata reads');
                const streamItems = new Map(streamObjects.map((name, index) => [name, streamItemList[index]]));
                const malformed: Array<{ field: string; code: string; message: string }> = [];
                const declaredFilters = related.map((entry, index) => {
                    if (entry.filter === undefined) return undefined;
                    try {
                        return parseFilterAST(entry.filter);
                    } catch (error: any) {
                        malformed.push({ field: `related.${index}.filter`, code: 'invalid_filter', message: String(error?.message ?? error) });
                        return undefined;
                    }
                });
                related.forEach((entry, index) => {
                    const item = childItems[index];
                    if (!item || apiAccessDenialFromEnable(item.enable, entry.object, 'list')) return;
                    const def = fieldDefOf(item, entry.field);
                    if (!def || referenceOf(def) !== object) {
                        malformed.push({
                            field: `related.${index}.field`,
                            code: 'invalid_relationship',
                            message: `'${entry.field}' on '${entry.object}' is not a lookup, master-detail, user or tree field that references '${object}'.`,
                        });
                    }
                });
                if (malformed.length > 0) {
                    sendError(res, 400, 'VALIDATION_FAILED', 'Invalid record page request', {
                        details: { object, fields: malformed },
                    });
                    return;
                }

                // The record, as `GET /data/:object/:id` reads it. Its refusal
                // is the whole request's answer (the catch below).
                const got: any = await measureServerTiming(RECORD_PAGE_TIMING.record.name, () => p.getData({
                    object,
                    id,
                    ...(body.expand && body.expand.length > 0 ? { expand: body.expand } : {}),
                    ...scope,
                } satisfies ServerScopedDataRequest<GetDataRequest>), RECORD_PAGE_TIMING.record.desc);
                const record = got?.record ?? got;
                if (!record || typeof record !== 'object') throw recordNotFoundError(object, id, context);

                const answerRelated = async (entry: NonNullable<RecordPageRequest['related']>[number], index: number) => {
                    const head = { object: entry.object, field: entry.field };
                    const item = childItems[index];
                    const denial = item ? apiAccessDenialFromEnable(item.enable, entry.object, 'list') : null;
                    if (denial) {
                        const nested = nestedRefusalEnvelope(denial);
                        return { ...head, error: { code: nested.code, status: nested.status, message: nested.message } };
                    }
                    try {
                        const def = fieldDefOf(item, entry.field);
                        const parentScope = { [entry.field]: def && isMultiValueField(def) ? { $contains: id } : id };
                        const declared = declaredFilters[index];
                        const where = declared === undefined ? parentScope : { $and: [parentScope, declared] };
                        const found: any = await p.findData({
                            object: entry.object,
                            // Canonical QueryAST (#16337), with the list's
                            // `$count` as the request declares it.
                            query: {
                                object: entry.object,
                                where,
                                limit: entry.top,
                                count: true,
                                ...(entry.sort && entry.sort.length > 0 ? { orderBy: entry.sort } : {}),
                                // [#28470] the list read's own `$expand`, so
                                // its rows carry the names the list draws.
                                ...(entry.expand && entry.expand.length > 0 ? { expand: relationMap(entry.expand) } : {}),
                            },
                            ...scope,
                        } satisfies ServerScopedDataRequest<FindDataRequest>);
                        const records = Array.isArray(found?.records) ? found.records : [];
                        const total = typeof found?.total === 'number' ? found.total : records.length;
                        return { ...head, total, records };
                    } catch (error) {
                        return { ...head, error: refusalOf(error, entry.object) };
                    }
                };

                // [#28470] One stream read: `findData` over `name` as the
                // caller, behind that object's own exposure gate. A refusal is
                // the read's own, carried as the part's answer.
                const readStream = async (
                    name: string,
                    read: Record<string, unknown>,
                ): Promise<{ records: any[]; total: number; hasMore: boolean } | { error: PartRefusal }> => {
                    const item = streamItems.get(name);
                    const denial = item ? apiAccessDenialFromEnable(item.enable, name, 'list') : null;
                    if (denial) {
                        const nested = nestedRefusalEnvelope(denial);
                        return { error: { code: nested.code, status: nested.status, message: nested.message } };
                    }
                    try {
                        const found: any = await p.findData({
                            object: name,
                            query: { object: name, ...read },
                            ...scope,
                        } satisfies ServerScopedDataRequest<FindDataRequest>);
                        const records = Array.isArray(found?.records) ? found.records : [];
                        const total = typeof found?.total === 'number' ? found.total : records.length;
                        return { records, total, hasMore: found?.hasMore === true };
                    } catch (error) {
                        return { error: refusalOf(error, name) };
                    }
                };

                // [#39271] Every row of one stream read, as the spec's stream
                // table spells the discussion: no page size. A deployment with
                // a data page size (`OS_DATA_DEFAULT_PAGE_SIZE` /
                // `OS_DATA_MAX_PAGE_SIZE`) answers a read that names no page
                // with its first page and `hasMore`, so while an answer says
                // there is more the next page is read, the size the first page
                // was and starting where the rows read so far end. With no page
                // size the first answer is the whole set, read once. The data
                // door's `hasMore` is its count against the window, so the
                // paging ends when the rows are read, whatever the thread's
                // length. A deployment's row budget (`OS_DATA_QUERY_ROW_BUDGET`)
                // bounds how deep one read may walk: the last page is cut to end
                // at the budget, and a thread with rows past it is the door's
                // own refusal of the read that would walk there
                // (`QUERY_ROW_BUDGET_EXCEEDED`), carried as the part's answer,
                // never the rows read so far passed off as the thread.
                // [#39297] `walked` is the rows earlier chunks of the same
                // logical read already walked (the reactions, read in id
                // chunks): the budget counts them too. Each chunk is its own
                // query to the door, which counts from its own offset 0, so a
                // walk past the budget across chunks is refused here, by the
                // door's own rule (`planQueryReadWindow`) asked of the whole
                // walk — the same refusal, never the rows read so far.
                const readWholeStream = async (
                    name: string,
                    where: Record<string, unknown>,
                    walked = 0,
                ): Promise<{ records: any[] } | { error: PartRefusal }> => {
                    const first = await readStream(name, { where, orderBy: DISCUSSION_ORDER });
                    if ('error' in first) return first;
                    const records = [...first.records];
                    if (walked > 0) {
                        const refusal = budgetRefusalOfWalk(name, walked, records.length);
                        if (refusal) return refusal;
                    }
                    if (!first.hasMore || records.length === 0) return { records };
                    const pageSize = records.length;
                    const { rowBudget } = resolveQueryReadLimits();
                    for (;;) {
                        const room = rowBudget === undefined ? pageSize : Math.min(pageSize, rowBudget - walked - records.length);
                        if (room <= 0 && walked > 0) {
                            const refusal = budgetRefusalOfWalk(name, walked + records.length, pageSize);
                            if (refusal) return refusal;
                        }
                        const page = await readStream(name, {
                            where,
                            orderBy: DISCUSSION_ORDER,
                            limit: room > 0 ? room : pageSize,
                            offset: records.length,
                        });
                        if ('error' in page) return page;
                        records.push(...page.records);
                        if (!page.hasMore || page.records.length === 0) return { records };
                    }
                };

                // [#39297] The data door's row-budget rule asked of a walk
                // `offset` rows deep that reads `limit` more: its refusal as
                // the part's answer, or `null` when the walk fits the budget
                // (or the deployment sets none).
                const budgetRefusalOfWalk = (name: string, offset: number, limit: number): { error: PartRefusal } | null => {
                    try {
                        const { rowBudget } = resolveQueryReadLimits();
                        planQueryReadWindow({ surface: 'list', object: name, offset, limit }, rowBudget === undefined ? {} : { rowBudget });
                        return null;
                    } catch (error) {
                        return { error: refusalOf(error, name) };
                    }
                };

                // [#39297] The reactions of `ids`, read in chunks of at most
                // `reactionReadChunkSize` ids (`REACTION_READ_CHUNK_SIZE`
                // says why), one chunk after another so the row budget counts
                // every chunk's rows, then merged into the discussion's one
                // order. One chunk is the database's own order, untouched.
                const readReactions = async (ids: string[]): Promise<{ records: any[] } | { error: PartRefusal }> => {
                    const records: any[] = [];
                    let chunks = 0;
                    for (let start = 0; start < ids.length; start += reactionReadChunkSize) {
                        const chunk = await readWholeStream(
                            COMMENT_REACTION_OBJECT,
                            { comment_id: { $in: ids.slice(start, start + reactionReadChunkSize) } },
                            records.length,
                        );
                        if ('error' in chunk) return chunk;
                        records.push(...chunk.records);
                        chunks += 1;
                    }
                    return { records: chunks > 1 ? records.sort(compareDiscussionOrder) : records };
                };

                // The whole thread, as the record feed reads it (no page size),
                // then its comments' reactions, each read whole
                // (`readWholeStream`; the reactions in id chunks,
                // `readReactions`); the reactions' refusal leaves the
                // comments answered.
                const answerDiscussion = async () => {
                    const comments = await readWholeStream(COMMENT_OBJECT, { thread_id: `${object}:${id}` });
                    if ('error' in comments) return { error: comments.error };
                    const ids = comments.records
                        .map((row: any) => row?.id)
                        .filter((value: unknown) => typeof value === 'string' || typeof value === 'number')
                        .map(String);
                    if (ids.length === 0) return { comments: comments.records, reactions: { records: [] } };
                    const reactions = await readReactions(ids);
                    return {
                        comments: comments.records,
                        reactions: 'error' in reactions ? { error: reactions.error } : { records: reactions.records },
                    };
                };

                const answerActivity = async (top: number) => {
                    const answer = await readStream(ACTIVITY_OBJECT, {
                        where: { object_name: object, record_id: id },
                        orderBy: [{ field: 'timestamp', order: 'desc' }],
                        limit: top,
                        count: true,
                        expand: relationMap(['actor_id']),
                    });
                    return 'error' in answer ? answer : { total: answer.total, records: answer.records };
                };

                // [#35724] `uploaded_by` expanded, as the activity's actor is:
                // the expansion is a read of `sys_user` as the caller, so a
                // reader who may read the uploader gets the user row (its name
                // for the panel's uploader column), and one who may not keeps
                // the stored bare id — shaped by the reader's own user-read
                // rights, and no wider.
                const answerAttachments = async (top: number) => {
                    const answer = await readStream(ATTACHMENT_OBJECT, {
                        where: { parent_object: object, parent_id: id },
                        orderBy: [{ field: 'created_at', order: 'desc' }],
                        limit: top,
                        count: true,
                        expand: relationMap(['uploaded_by']),
                    });
                    return 'error' in answer ? answer : { total: answer.total, records: answer.records };
                };

                // [#28737] The 动态 stream's size: each named source counted by
                // its read as the caller (`readStream`, so behind that object's
                // gate), as the spec's timeline table spells it. A source this
                // deployment does not serve holds no entry, as the page reads
                // such a stream as an empty one; a refused comment or activity
                // count refuses the part, and a refused ledger count is no
                // field change, as the stream then merges none. [#30343] The
                // stream draws one action that wrote both an activity row and
                // a ledger row as one entry, so with a field change counted
                // every update steps aside, and a create (a delete) steps
                // aside as often as both sources hold one: the fewer of the
                // two counts, as the stream pairs no more than that.
                const answerTimeline = async (
                    sources: NonNullable<RecordPageRequest['timeline']>,
                ): Promise<{ total: number } | { error: PartRefusal }> => {
                    const count = async (name: string, where: Record<string, unknown>): Promise<number | { error: PartRefusal }> => {
                        const answer = await readStream(name, { where, limit: 0, count: true });
                        if (!('error' in answer)) return answer.total;
                        return answer.error.code === 'OBJECT_NOT_FOUND' ? 0 : answer;
                    };
                    const ofRecord = { object_name: object, record_id: id };
                    const both = sources.activity && sources.fieldChanges;
                    /** The record's activity rows and ledger writes of one action, when both sources count. */
                    const ofAction = (action: 'create' | 'delete') =>
                        both
                            ? Promise.all([
                                count(ACTIVITY_OBJECT, { ...ofRecord, type: RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES[action] }),
                                count(AUDIT_LOG_OBJECT, { ...ofRecord, action }),
                            ])
                            : Promise.resolve([0, 0] as const);
                    const [comments, fieldChanges, activity, updates, creates, deletes] = await Promise.all([
                        sources.discussion ? count(COMMENT_OBJECT, { thread_id: `${object}:${id}` }) : 0,
                        sources.fieldChanges ? count(AUDIT_LOG_OBJECT, { ...ofRecord, action: { $in: FIELD_CHANGE_ACTIONS } }) : 0,
                        sources.activity
                            ? count(ACTIVITY_OBJECT, { ...ofRecord, type: { $nin: [...RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES] } })
                            : 0,
                        // The updates that step aside once a field change is counted.
                        both ? count(ACTIVITY_OBJECT, { ...ofRecord, type: RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE }) : 0,
                        ofAction('create'),
                        ofAction('delete'),
                    ]);
                    if (typeof comments !== 'number') return comments;
                    if (typeof activity !== 'number') return activity;
                    if (typeof updates !== 'number') return updates;
                    let paired = 0;
                    for (const [rows, writes] of [creates, deletes]) {
                        if (typeof rows !== 'number') return rows;
                        // A refused ledger count pairs nothing, as the stream then merges none.
                        paired += Math.min(rows, typeof writes === 'number' ? writes : 0);
                    }
                    const changes = typeof fieldChanges === 'number' ? fieldChanges : 0;
                    return { total: comments + changes + activity - (changes > 0 ? updates + paired : 0) };
                };

                const answerFieldAccess = async () => {
                    try {
                        const security = await this.resolveSecurityService(environmentId, req);
                        if (typeof security?.getRecordFieldAccess !== 'function') {
                            return { error: { code: 'NOT_IMPLEMENTED', status: 501, message: 'The record field projection is not available on this deployment.' } };
                        }
                        const access = await security.getRecordFieldAccess(object, id, context);
                        if (access === null) throw recordNotFoundError(object, id, context);
                        if (access === undefined) {
                            return { error: { code: 'NOT_IMPLEMENTED', status: 501, message: `The record field projection has no answer for '${object}'.` } };
                        }
                        return access;
                    } catch (error) {
                        return { error: refusalOf(error, object) };
                    }
                };

                const answerExplain = async () => {
                    // Resolved once and shared by every operation, inside each
                    // operation's own `try`: a security service that cannot be
                    // resolved is each operation's refusal (the `503`
                    // `GET /security/explain` answers), as the fieldAccess
                    // part's is its own, and the page still answers.
                    let resolvingSecurity: ReturnType<RecordPageRouteHost['resolveSecurityService']> | undefined;
                    const verdictOnly = body.explainForm === 'verdict';
                    const answerOperation = async (operation: RecordPageExplainOperation): Promise<unknown> => {
                        try {
                            // `POST /security/explain` answers only an
                            // identified caller; so does this part.
                            if (!context?.userId) {
                                return { error: { code: 'UNAUTHORIZED', status: 401, message: 'The access-explanation endpoint requires an authenticated caller.' } };
                            }
                            const security = await (resolvingSecurity ??= this.resolveSecurityService(environmentId, req));
                            if (typeof security?.explain !== 'function') {
                                return { error: { code: 'NOT_IMPLEMENTED', status: 501, message: 'Access explanation is not available on this deployment.' } };
                            }
                            const decision = await security.explain({ object, operation, recordId: id } as any, context);
                            return verdictOnly ? explainVerdictOf(decision, operation) : decision;
                        } catch (error) {
                            return { error: refusalOf(error, object) };
                        }
                    };
                    const operations = [...new Set(body.explain ?? [])];
                    // [#42434] A service that answers several operations in one
                    // call settles the caller and the explained context once
                    // for all of them, instead of once per operation. Each
                    // operation keeps its own answer (and its own refusal); a
                    // refusal of the call itself is each operation's refusal.
                    const answerTogether = async (): Promise<unknown[] | undefined> => {
                        if (operations.length < 2 || !context?.userId) return undefined;
                        let security: any;
                        try {
                            security = await (resolvingSecurity ??= this.resolveSecurityService(environmentId, req));
                        } catch {
                            return undefined;
                        }
                        if (typeof security?.explainOperations !== 'function') return undefined;
                        try {
                            const settled: ReadonlyArray<PromiseSettledResult<unknown>> =
                                await security.explainOperations({ object, operations, recordId: id }, context);
                            return await Promise.all(operations.map(async (operation, index) => {
                                const answer = settled?.[index];
                                // A service that left an operation unanswered
                                // is asked that one on its own.
                                if (!answer) return answerOperation(operation);
                                if (answer.status === 'rejected') return { error: refusalOf(answer.reason, object) };
                                return verdictOnly ? explainVerdictOf(answer.value, operation) : answer.value;
                            }));
                        } catch (error) {
                            const refusal = { error: refusalOf(error, object) };
                            return operations.map(() => refusal);
                        }
                    };
                    // [#41787] The operations are independent questions, asked
                    // together: the part takes as long as the slowest of them,
                    // not their sum. Each answer keeps its own key.
                    const answers = (await answerTogether()) ?? await Promise.all(operations.map(answerOperation));
                    return Object.fromEntries(operations.map((operation, index) => [operation, answers[index]]));
                };

                const answerApprovals = async () => {
                    try {
                        const provider = this.approvalsServiceProvider;
                        // [#30011] The REQUEST's environment, through the shared
                        // resolver, as the `/approvals` door asks it — the raw
                        // `undefined` of the unscoped mount read the host's.
                        const svc = provider
                            ? await this.resolveRequestEnvironmentId(environmentId, req)
                                .then((envId) => provider(envId))
                                .catch(() => undefined)
                            : undefined;
                        if (!svc) return { requests: [], lock: null };
                        const rows: any[] = (await svc.listRequests({ object, recordId: id }, context ?? {})) ?? [];
                        const pending = rows.find((r) => r?.status === 'pending');
                        let enriched: any = null;
                        if (pending && typeof svc.getRequest === 'function') {
                            const full = await svc.getRequest(pending.id, context ?? {}).catch(() => null);
                            if (full && full.id === pending.id) enriched = { ...pending, ...full };
                        }
                        const requests = enriched ? rows.map((r) => (r === pending ? enriched : r)) : rows;
                        // The lock door's own projection (`recordLockPayload`):
                        // `locked`, and `lockSource` on a locked record, so the
                        // page tells a line held by its own approval from one
                        // held by its master's, as the grid does.
                        let lock: ReturnType<typeof recordLockPayload> | null = null;
                        if (typeof svc.getRecordLock === 'function') {
                            const answer = await svc.getRecordLock(object, id, context ?? {});
                            lock = answer ? recordLockPayload(answer) : null;
                        }
                        return { requests, lock };
                    } catch (error) {
                        return { error: refusalOf(error, object) };
                    }
                };

                // [#38995] The data layer's lock, as `GET /data/:object/:id/lock`
                // reads it: the protocol's `getRecordLock` as the caller, served
                // through that door's projection, field by field. A protocol
                // without the read is that door's `501`, carried as the part's
                // refusal and never "unlocked"; an unreadable record (the door's
                // 404) cannot reach here, as the record read above refused first.
                const answerDataLock = async () => {
                    try {
                        const read = (p as { getRecordLock?: (request: Record<string, unknown>) => Promise<RecordLock | null | undefined> }).getRecordLock;
                        const lock = typeof read === 'function' ? await read.call(p, { object, id, ...scope }) : undefined;
                        if (lock === undefined) return { error: { ...DATA_LOCK_NOT_IMPLEMENTED } };
                        if (lock === null) throw recordNotFoundError(object, id, context);
                        return recordLockAnswer(lock);
                    } catch (error) {
                        return { error: refusalOf(error, object) };
                    }
                };

                // [#46763] What lets this caller read the record they were just
                // answered, from the security service that judges the write doors.
                const answerReadBasis = async () => {
                    try {
                        const security = await this.resolveSecurityService(environmentId, req);
                        if (typeof security?.getRecordReadBasis !== 'function') {
                            return { error: { code: 'NOT_IMPLEMENTED', status: 501, message: 'The read basis of a record is not available on this deployment.' } };
                        }
                        return await security.getRecordReadBasis(object, id, context);
                    } catch (error) {
                        return { error: refusalOf(error, object) };
                    }
                };

                // [#42434] Each part asked is timed as its own `Server-Timing`
                // member (`RECORD_PAGE_TIMING`), so a reading of a slow page
                // names the part that held it. The parts run together, so the
                // request waits for the slowest of them, not their sum.
                const timed = <T>(part: RecordPagePart, answer: () => Promise<T>): Promise<T> =>
                    measureServerTiming(RECORD_PAGE_TIMING[part].name, answer, RECORD_PAGE_TIMING[part].desc);
                const [relatedAnswers, fieldAccess, explain, approvals, dataLock, readBasis, discussion, activity, attachments, timeline] = await Promise.all([
                    related.length > 0 ? timed('related', () => Promise.all(related.map(answerRelated))) : Promise.resolve([]),
                    body.fieldAccess ? timed('fieldAccess', answerFieldAccess) : Promise.resolve(undefined),
                    body.explain && body.explain.length > 0 ? timed('explain', answerExplain) : Promise.resolve(undefined),
                    body.approvals ? timed('approvals', answerApprovals) : Promise.resolve(undefined),
                    body.dataLock ? timed('dataLock', answerDataLock) : Promise.resolve(undefined),
                    body.readBasis ? timed('readBasis', answerReadBasis) : Promise.resolve(undefined),
                    body.discussion ? timed('discussion', answerDiscussion) : Promise.resolve(undefined),
                    body.activity ? timed('activity', () => answerActivity(body.activity!.top)) : Promise.resolve(undefined),
                    body.attachments ? timed('attachments', () => answerAttachments(body.attachments!.top)) : Promise.resolve(undefined),
                    body.timeline ? timed('timeline', () => answerTimeline(body.timeline!)) : Promise.resolve(undefined),
                ]);

                sendOk(res, {
                    object,
                    id,
                    record,
                    related: relatedAnswers,
                    ...(fieldAccess !== undefined ? { fieldAccess } : {}),
                    ...(explain !== undefined ? { explain } : {}),
                    ...(approvals !== undefined ? { approvals } : {}),
                    ...(dataLock !== undefined ? { dataLock } : {}),
                    ...(readBasis !== undefined ? { readBasis } : {}),
                    ...(discussion !== undefined ? { discussion } : {}),
                    ...(activity !== undefined ? { activity } : {}),
                    ...(attachments !== undefined ? { attachments } : {}),
                    ...(timeline !== undefined ? { timeline } : {}),
                });
            } catch (error: any) {
                const mapped = mapDataError(error, object);
                logUnexpectedRouteError(error, mapped);
                // [#38507] A refusal carrying a `userMessage` (the record read's
                // localized `404 RECORD_NOT_FOUND`, a hook's own sentence) says it
                // varies by `Accept-Language`, as the `/data` routes do
                // (`answerVariesByLanguage`, `@objectstack/types`).
                if (answerVariesByLanguage(mapped.body)) res.header('Vary', [LOCALIZED_ANSWER_VARY]);
                applyRetryAfter(res, mapped.body);
                res.status(mapped.status).json(mapped.body);
            }
        },
        metadata: {
            summary: 'Record page payload: the record, its related lists\' counts and first rows, its field projection, access verdicts, approval state, data lock, discussion, activity, attachments and timeline count in one request',
            tags: ['data'],
        },
    });
}
