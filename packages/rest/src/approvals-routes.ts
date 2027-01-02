// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23050 slice 3] The approval routes of `RestServer` — the request list and
 * read, the two decisions (`approve`, `reject`), `recall`, the two flow moves
 * (`revise`, `resubmit`), the four thread interactions (`reassign`, `remind`,
 * `request-info`, `comment`) and the audit trail — moved out of
 * `rest-server.ts` whole.
 *
 * A MOVE, not a redesign. The function below is the body of
 * `RestServer#registerApprovalsEndpoints` as it stood, re-indented one level
 * and otherwise unedited: the same routes, registered in the same order, by
 * the same handlers, answering the same bodies. `handleApprovalError`'s prefix
 * map and the three route factories (`decisionRoute`, `flowMoveRoute`,
 * `threadRoute`) moved with it, unchanged.
 *
 * ## How the moved body reaches the class
 *
 * The shape slice 1 set (`data-action-routes.ts`' header carries the full
 * reasoning), with slice 2's refinement. The class keeps its private
 * `registerApprovalsEndpoints` — the published `dist/*.d.ts` lists its name,
 * docblock and position — and its body is one {@link ApprovalsRouteHost}
 * literal plus `registerApprovalsEndpoints.call(host, basePath)`. A method is
 * handed over as a closure that calls it on the server at call time, so a test
 * double or spy set on the server is still the one the body reaches.
 *
 * Each field was checked on its own, not inherited from an earlier slice:
 *
 * - `routeManager` goes BY VALUE. The body reads it only while registration
 *   runs — every `register` call, the three route factories' included, since
 *   each factory is invoked during registration — and the class's one
 *   `routeManager` reassignment wraps `registerMetadataEndpointsInner`, never
 *   this registrar.
 * - `approvalsServiceProvider` goes as a GETTER. `resolveService` reads it at
 *   REQUEST time, and the field is not `readonly`, so a value copied at
 *   registration could part from it. The getter reads the field the handler
 *   read, when it read it.
 * - `config` goes BY VALUE, as `data-action-routes.ts` takes it: the two lock
 *   doors read `crud.dataPrefix` alone, the prefix `record-lock-routes.ts`
 *   registers their successors under.
 *
 * Module-level helpers stay where they were and are imported:
 * `APPROVAL_REQUEST_LIST_PARAMS`, `UNDECLARED_WHOLE_NUMBER_PARAM` and
 * `readDeclaredQueryNumber` from `rest-server.ts`, which already exported all
 * three; the rest from the modules `rest-server.ts` imports them from. No
 * export was added anywhere, so the published surface does not move.
 */

// [#13807] The recogniser half of the stranded-decision carrier — see
// `handleApprovalError` below. Constructor and reader share one module in
// `@objectstack/types` because the producer is a PLUGIN and rest cannot
// import one.
import { declaredUserMessage, strandedDecisionDetails, sendError as sendEnvelopeError, sendOk } from '@objectstack/types';
// [#29880] The declared value set of `sys_approval_request.status`. The
// object's select options are built FROM this list (#3786), so it is the
// object's own declaration, read where the object reads it, and not a second
// list kept beside it.
import {
    APPROVAL_DECIDER_CREDENTIAL,
    APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS,
    APPROVAL_STATUSES,
    type ApprovalStatus,
    type DeciderCredential,
} from '@objectstack/spec/contracts';
import {
    classifiedRefusalAnswer,
    nestedRefusalEnvelope,
    sandboxFaultAnswer,
    handleRouteError,
} from './error-response.js';
import { logError } from './log.js';
import { refuseRepeatedQueryParams } from './query-multiplicity.js';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import {
    APPROVAL_REQUEST_LIST_PARAMS,
    UNDECLARED_WHOLE_NUMBER_PARAM,
    readDeclaredQueryNumber,
    type RestServer,
} from './rest-server.js';
import { answerNotReady } from './not-ready-route-answer.js';

/**
 * [#26314] The closed query-parameter set of
 * `GET {basePath}/approvals/records/:object/:recordId/lock`: EMPTY.
 * **Measured**: the handler reads the object and the record id from the path
 * and nothing from the query string, and neither do the helpers it calls
 * (the caller's context comes from the session and headers). A name sent there is
 * refused with the located 400 (AGENTS.md route rule 5), never dropped.
 */
export const APPROVAL_RECORD_LOCK_PARAMS: readonly string[] = [];

/**
 * The closed query-parameter set of
 * `POST {basePath}/approvals/records/:object/locks`: EMPTY. **Measured**: the
 * handler reads the object from the path and the ids from the body, nothing
 * from the query string (the caller's context comes from the session and
 * headers). A name sent there is refused with the located 400, never dropped.
 */
export const APPROVAL_RECORD_LOCKS_PARAMS: readonly string[] = [];

/** The path of a record-lock door, the part before `/approvals/records/` first. */
const APPROVAL_RECORD_LOCK_PATH = /^(.*)\/approvals\/records\/([^/]+\/(?:[^/]+\/lock|locks))\/?$/;

/**
 * The headers every answer of the two deprecated record-lock doors carries
 * (ruling 7879734535: kept as published, removed at the next protocol major):
 * `Deprecation`, and `Link` naming the data layer's lock read of the same
 * record or records (ADR-0162 D9). The pairing, and the reason there is no
 * `Sunset` date, are `metaItemLayersDeprecationHeaders`'.
 *
 * `requestPath` is the path THIS request arrived on (`IHttpRequest.path`),
 * never the registered one, which on the environment-scoped mount is a
 * template no client can request. It is parsed as a URL path because an
 * adapter may hand it over decoded, and the parse percent-encodes it again. A
 * request whose path is not a lock door's names no successor: `Deprecation`
 * alone, never a guessed `Link`.
 */
export function approvalRecordLockDeprecationHeaders(
    requestPath: unknown,
    dataPrefix: string,
): { Deprecation: 'true'; Link?: string } {
    const path = typeof requestPath === 'string' && requestPath.startsWith('/')
        ? new URL(`http://rest-server.invalid${requestPath}`).pathname
        : '';
    const door = APPROVAL_RECORD_LOCK_PATH.exec(path);
    return door
        ? { Deprecation: 'true', Link: `<${door[1]}${dataPrefix}/${door[2]}>; rel="successor-version"` }
        : { Deprecation: 'true' };
}

/** The body keys `POST {basePath}/approvals/records/:object/locks` reads: `recordIds` alone. */
const APPROVAL_RECORD_LOCKS_BODY_KEYS: readonly string[] = ['recordIds'];

/**
 * Read the body of `POST {basePath}/approvals/records/:object/locks`: the ids,
 * or the sentence that refuses the request. Every shape is refused whole,
 * never trimmed: a body key the door does not read, a `recordIds` that is not
 * a list of non-empty strings, an empty list and one over
 * {@link APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS}.
 */
export function readRecordLocksBody(body: unknown): { recordIds: string[] } | { refusal: string } {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return { refusal: 'The request body must be a JSON object of the form {"recordIds": ["<id>", ...]}.' };
    }
    const unknown = Object.keys(body).filter((key) => !APPROVAL_RECORD_LOCKS_BODY_KEYS.includes(key));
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
    if (ids.length > APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS) {
        return {
            refusal: `"recordIds" carries ${ids.length} ids; one request carries at most `
                + `${APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS}. Send the rest in another request. Nothing was read.`,
        };
    }
    return { recordIds: ids as string[] };
}

/**
 * What both record-lock doors serve of a service's answer for a readable
 * record: `locked`, and — on a locked record only — `lockSource`, `'record'`
 * or `'master'` (ruling 7148480184). Built field by field, so whatever else an
 * implementation hands back (a request id, a `pending` flag) is never served:
 * the answer stays one lock bit plus one kind bit (#8652 ruling 5299823744).
 * A locked answer from an implementation that names no kind is served
 * `{ locked: true }` alone, never a guessed kind. The record page composite
 * (`record-page-routes.ts`) serves its `approvals.lock` through this too, so
 * the fifth door cannot answer a different lock than these two.
 */
export function recordLockPayload(
    lock: { locked: boolean; lockSource?: unknown },
): { locked: boolean; lockSource?: 'record' | 'master' } {
    if (lock.locked !== true) return { locked: false };
    const source = lock.lockSource;
    return source === 'record' || source === 'master' ? { locked: true, lockSource: source } : { locked: true };
}

/**
 * [#29880] Read `?status=` on `GET {basePath}/approvals/requests` against the
 * value set `sys_approval_request.status` declares.
 *
 * **Measured** at c5800818: the route checked parameter NAMES (#7527) and
 * handed the VALUE to the service as is, so `?status=bogus` (or `Pending`)
 * answered 200 `{"data":[]}`. A caller could not tell "nothing in that
 * state" from "that state does not exist", and an integration polling the
 * inbox with a misspelt status skipped every pending approval in silence.
 * The same reading forwarded a comma list (`?status=pending,returned`, the
 * spelling `@objectstack/client`'s `approvals.listRequests` sends for an
 * array) as ONE string, which matched no row either.
 *
 * Now each comma-separated entry must be one of {@link APPROVAL_STATUSES},
 * spelt exactly. One entry goes to the service as a string, several as the
 * array `IApprovalService.listRequests` already accepts (it pushes the array
 * down as `$in`). An empty value or an empty entry (`?status=`,
 * `?status=pending,`) names no status, so it is refused too: read as absent it
 * would widen the answer to every status. A known value with no rows still
 * answers 200 `[]`.
 *
 * Returns the filter value, `undefined` when the parameter is absent, or the
 * located refusal sentence.
 */
function readApprovalStatusFilter(
    raw: unknown,
): { status: ApprovalStatus | ApprovalStatus[] | undefined } | { refusal: string } {
    if (raw === undefined) return { status: undefined };
    const allowed: readonly string[] = APPROVAL_STATUSES;
    // [#30525] A value the query parser built into something other than a
    // string (`?status[$ne]=pending` arrives as an object) has no entry to
    // name: quoting `String(raw)` printed `"[object Object]"`. Say what shape
    // the parameter takes instead. Same 400, same envelope, service not asked.
    if (typeof raw !== 'string') {
        return {
            refusal: 'The "status" query parameter must be one status, or several separated by '
                + `commas, given as plain text. Allowed values: ${allowed.join(', ')}.`,
        };
    }
    const entries = raw.split(',').map((s) => s.trim());
    const unknown = entries.filter((s) => !allowed.includes(s));
    if (unknown.length > 0) {
        const named = [...new Set(unknown)].map((s) => `"${s}"`).join(', ');
        return {
            refusal: `The "status" query parameter does not accept ${named}: an approval request `
                + `has no such status. Allowed values: ${allowed.join(', ')}. Supply one, or several `
                + 'separated by commas. This endpoint will not answer an empty list for a status '
                + 'that does not exist, because that answer reads the same as "nothing in that status".',
        };
    }
    const statuses = [...new Set(entries)] as ApprovalStatus[];
    return { status: statuses.length === 1 ? statuses[0] : statuses };
}

/**
 * The `RestServer` members {@link registerApprovalsEndpoints} reads — every one
 * of them, and no other. Each is typed AS the class member (an indexed access
 * on the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 * See the module header for why `approvalsServiceProvider` is a getter.
 */
export interface ApprovalsRouteHost {
    readonly config: RestServer['config'];
    readonly routeManager: RestServer['routeManager'];
    readonly approvalsServiceProvider: RestServer['approvalsServiceProvider'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    enforceAuth: RestServer['enforceAuth'];
}

/** The declared refusals of the approvals service: each by its message prefix, with the status and code it answers. */
const APPROVAL_REFUSALS: ReadonlyArray<readonly [RegExp, number, string]> = [
    [/^VALIDATION_FAILED/, 400, 'VALIDATION_FAILED'],
    [/^DUPLICATE_REQUEST/, 409, 'DUPLICATE_REQUEST'],
    [/^INVALID_STATE/, 409, 'INVALID_STATE'],
    [/^THROTTLED/, 429, 'THROTTLED'],
    [/^FORBIDDEN/, 403, 'FORBIDDEN'],
    [/^REQUEST_NOT_FOUND/, 404, 'REQUEST_NOT_FOUND'],
    // #4420 — the request and its flow run disagree about whether
    // the work can still proceed. A conflict, like INVALID_STATE:
    // the row is fine, the run behind it is not.
    [/^RESUME_TARGET_LOST/, 409, 'RESUME_TARGET_LOST'],
    // The outcome IS recorded and its run is stranded — a genuine
    // server-side inconsistency, but named, so the client can say
    // which run needs an operator instead of showing a bare 500.
    [/^RESUME_FAILED/, 500, 'RESUME_FAILED'],
    // The write IS recorded and NOT rolled back, but the updated
    // row is invisible inside the caller's organization scope, so
    // the result envelope cannot be built. Same class as
    // RESUME_FAILED — a genuine server-side inconsistency, named
    // (commit 5b3ff63cc): read the request back with a system or
    // matching-organization context.
    [/^READ_BACK_FAILED/, 500, 'READ_BACK_FAILED'],
];

/**
 * A declared refusal of the approvals service as a door words it: the code,
 * and the sentence without the code in front. `undefined` for anything else.
 * [#47939] The hand-over of a banned user's approvals
 * (`user-work-routes.ts`) words a refused request with it.
 */
export function approvalRefusalOf(err: any): { status: number; code: string; message: string } | undefined {
    const msg = String(err?.message ?? err ?? '');
    for (const [re, status, code] of APPROVAL_REFUSALS) {
        // [#13095] The strip is anchored to the CODE this row just
        // answered — the same declared-code anchoring
        // `withoutDeclaredCodePrefix` (error-response.ts) and
        // `respondSharingError`'s prefix arm apply, converged here
        // by the 2026-08-31 ruling. The blanket
        // SCREAMING_SNAKE-colon regex that used to sit here
        // (`/^[A-Z_]+:\s*/`) is exactly the shape #12975 rejected:
        // it could eat a token the wire carries nowhere else (a
        // message opening with a DIFFERENT capitalised word and a
        // colon), where the anchored form can only ever remove a
        // duplicate of the `code` already on the wire.
        if (re.test(msg)) return { status, code, message: msg.replace(new RegExp(`^${code}:\\s*`), '') };
    }
    return undefined;
}

/**
 * Register approval endpoints — `RestServer#registerApprovalsEndpoints`' body,
 * called by that method with the server as `this`. The method's own docblock,
 * which the published declaration carries, names the routes.
 */
export function registerApprovalsEndpoints(this: ApprovalsRouteHost, basePath: string): void {
    // Approval routes live at the top of the API surface (e.g.
    // `/api/v1/approvals/requests/:id/approve`). Approvals are a
    // cross-cutting capability — a request is not a record on a single
    // CRUD object, so anchoring it on `basePath` (instead of
    // `${basePath}/data`) keeps the URL semantics honest.
    const dataPath = basePath;
    const isScoped = basePath.includes('/environments/:environmentId');

    // [#30011] The provider is asked for the environment the REQUEST is in,
    // through the one resolver every REST-owned route shares: the scoped
    // param when the mount carries one, else the host's request→environment
    // answer (a hostname-routed request arrives here with no id at all).
    // Passing the raw `undefined` on the unscoped mount is how a hosted
    // environment's approvals were read from the host kernel.
    const resolveService = async (environmentId: string | undefined, req: any) => {
        if (!this.approvalsServiceProvider) return undefined;
        try {
            const envId = await this.resolveRequestEnvironmentId(environmentId, req);
            return await this.approvalsServiceProvider(envId);
        }
        catch { return undefined; }
    };
    const respond501 = (res: any) => res.status(501).json({
        code: 'NOT_IMPLEMENTED',
        message: 'Approvals service is not configured on this deployment',
    });
    // Set before the handler's first gate, so a refusal carries it too.
    const advertiseLockSuccessor = (req: any, res: any) => {
        const headers = approvalRecordLockDeprecationHeaders(req.path, this.config.crud.dataPrefix);
        for (const [name, value] of Object.entries(headers)) res.header(name, value);
    };
    // One request read as the caller, and one `404 REQUEST_NOT_FOUND`, for
    // every door that answers about a single request: `getRequest` answers
    // `null` alike for an id it does not hold and for a request outside the
    // caller's visibility, so the doors leak nothing about existence.
    const readableRequestOr404 = async (svc: any, id: string, context: any, res: any) => {
        const row = await svc.getRequest(id, context ?? {});
        if (!row) res.status(404).json({ code: 'REQUEST_NOT_FOUND', error: `Approval request '${id}' not found` });
        return row;
    };
    const handleApprovalError = (res: any, err: any): boolean => {
        // [#13807, maintainer ruling 2026-09-04 batch #37] The
        // machine-readable half of a stranded decision, when the service
        // attached one. The status code does NOT move — a recorded
        // decision whose run strands is still a failure and the ruling
        // upholds that — but the body stops being prose only: `finalized`
        // says the decision stands, `decision` / `runId` name what and
        // where, and `repairable` carries the engine's own `'stranded'`
        // discriminator through instead of dying at the door.
        //
        // Before this, a caller reading 500 had exactly one honest move —
        // assume the rejection did not happen — and it was the wrong one:
        // the row IS terminal and the record's mirrored status HAS moved.
        // An operator had to regex the run id out of a sentence.
        //
        // ⛔ Presence-gated, never synthesised. `strandedDecisionDetails`
        // returns `undefined` for any error that did not carry a complete
        // envelope, and this then answers exactly the body it always did —
        // a `RESUME_FAILED` from a caller with no decision to report must
        // not be dressed up as one.
        const stranded = strandedDecisionDetails(err);
        // [#36463] The refusal's end-user text, when the service marked one
        // on the thrown error (`ApiErrorSchema.userMessage`: presence is the
        // marking, read once through `declaredUserMessage`). At the top level
        // of this flat body, the member the stranded envelope below already
        // carries its own `userMessage` in, and the one `@objectstack/client`
        // lifts from this dialect. Status-agnostic, as the contract declares
        // it: every row answers it when the producer marked one, and none
        // invents one. The decide refusal of a submitter's own approval is
        // its producer, in the decider's language.
        const marked = declaredUserMessage(err);
        const declared = approvalRefusalOf(err);
        if (declared) {
            res.status(declared.status).json({
                code: declared.code,
                error: declared.message,
                ...(marked !== undefined ? { userMessage: marked } : {}),
                // Anchored to the code the envelope describes, for the
                // same reason the strip of that code is: these four facts
                // are about a recorded-decision-with-stranded-run and
                // about nothing else.
                //
                // [#34579] …and, when the run stranded on a refusal,
                // that refusal: `innerRefusal` (ruling B′ on #24914,
                // the engine's own shape) and the marked `userMessage`
                // at the top level, the channel a record save's refusal
                // and every flow door's `FLOW_FAILED` already use. Both
                // are present only when the producer attached them and
                // the recogniser accepted them.
                ...(declared.code === 'RESUME_FAILED' && stranded ? stranded : {}),
            });
            return true;
        }
        // [#22719] A refusal no prefix above matches is asked of the `/data`
        // door's own classification before the caller's outer 500 relays
        // `.message`. For a sandboxed hook's refusal `.message` is the
        // QuickJS debug wrapper, so all nine write routes here answered
        // `500 APPROVAL_*_FAILED` with `hook '<name>' threw: Error: …` where
        // every conforming write door answers the hook's own sentence; a
        // refusal declaring `status`/`statusCode` + `code` is answered at
        // its own status too.
        //
        // AFTER the mapping, deliberately: every row above answers a code
        // this family publishes, and none can read a sandbox error (its
        // `.message` opens with the wrapper), so asking here moves only what
        // used to reach the 500. Nested envelope, for the reason the
        // sharing-rule family's `SHARING_NOT_ENABLED` arm gives: a new arm
        // does not copy the flat `{ code, error }` dialect.
        const refusal = classifiedRefusalAnswer(err);
        if (refusal) {
            const nested = nestedRefusalEnvelope(refusal);
            sendEnvelopeError(res, nested.status, nested.code, nested.message, nested.extra);
            return true;
        }
        // [#22764] A sandboxed body the doors answer as a FAULT — one that
        // crashed, or a refusal that declared a 5xx — answers as the doors
        // do rather than reaching the caller's outer `500
        // APPROVAL_*_FAILED`, which relayed the QuickJS wrapper around the
        // native error text. Logged here because answering it skips the
        // outer arm's log line, and the operator is now the only reader.
        const fault = sandboxFaultAnswer(err);
        if (fault) {
            logError('[REST] approval error:', err);
            const nested = nestedRefusalEnvelope(fault);
            sendEnvelopeError(res, nested.status, nested.code, nested.message, nested.extra);
            return true;
        }
        return false;
    };

    // ── Requests ──────────────────────────────────────────────
    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/approvals/requests`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const svc = await resolveService(environmentId, req);
                if (!svc) {
                    // No approvals plugin loaded — return empty list rather than 501
                    // so Console badge polls don't spam the error log on deployments
                    // that don't run an approvals workflow.
                    res.json({ data: [] });
                    return;
                }
                // [#7527] The closed parameter set for this route, measured
                // from what the handler below actually reads. A name outside
                // it is REFUSED, never dropped: `?assignedToMe=true` used to
                // answer 200 with the whole list, and an ignored filter is
                // indistinguishable from one that matched everything. Paging
                // (`limit`/`offset`) and the snake_case alias spellings are
                // in the set because the handler honours them — a whitelist
                // built from the filters alone would break paging.
                if (refuseUnknownQueryParams(req, res, APPROVAL_REQUEST_LIST_PARAMS)) return;
                // [#6877] `approverId` / `approver_id` are the model case
                // for the multi-valued side and are therefore NOT listed:
                // the block immediately below reads their array arm ON
                // PURPOSE. Everything else here narrows the list to one
                // value and is declared single-valued.
                if (refuseRepeatedQueryParams(req, res, [
                    'object', 'recordId', 'record_id', 'status',
                    'submitterId', 'submitter_id', 'q', 'limit', 'offset',
                ])) return;
                const q = req.query ?? {};
                // `approverId` accepts a single id, a comma-separated
                // list, or the param repeated (→ array). Normalise all
                // three to a string[] so the Console can resolve "my
                // pending approvals" across every identity (user id /
                // email / role:<r>) in ONE request rather than looping.
                const rawApprover = q.approverId ?? q.approver_id;
                const approverIds = (Array.isArray(rawApprover) ? rawApprover : (rawApprover != null ? [rawApprover] : []))
                    .flatMap((s: any) => String(s).split(','))
                    .map((s: string) => s.trim())
                    .filter(Boolean);
                // [#20139] Read, not coerced. `?limit=abc` (or `Infinity`) was
                // `NaN`, dropped by an `isFinite` guard, and answered with the
                // UNPAGED 500-row window and no `total` — a caller asking for a
                // page got a different shape of answer; `?offset=abc` was dropped
                // to the first page. `?limit=` / `?offset=` became `Number('')` =
                // 0: a ONE-row page, or the service's 50-row paged mode the caller
                // never asked for — so empty is refused here, not read as absent.
                // No request schema is declared for this door, so both read as
                // whole numbers; the service's own `[1, 200]` clamp is unchanged.
                //
                // Caught HERE, not by the catch below: that one answers every
                // throw `500 APPROVAL_REQUEST_LIST_FAILED`, and a query value the
                // door cannot read is the caller's `400`.
                let limit: number | undefined;
                let offset: number | undefined;
                try {
                    limit = readDeclaredQueryNumber(q, 'limit',
                        UNDECLARED_WHOLE_NUMBER_PARAM, { emptyIsAbsent: false });
                    offset = readDeclaredQueryNumber(q, 'offset',
                        UNDECLARED_WHOLE_NUMBER_PARAM, { emptyIsAbsent: false });
                } catch (refusal: any) {
                    handleRouteError(res, refusal);
                    return;
                }
                // [#29880] The status VALUE, read against the declared set —
                // after the name and arity gates above, so a request committing
                // several errors still gets the more fundamental answer first.
                // Same nested envelope as both of them.
                const statusRead = readApprovalStatusFilter(q.status);
                if ('refusal' in statusRead) {
                    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: statusRead.refusal } });
                    return;
                }
                const listFilter = {
                    object: q.object,
                    recordId: q.recordId ?? q.record_id,
                    status: statusRead.status,
                    approverId: approverIds.length ? approverIds : undefined,
                    submitterId: q.submitterId ?? q.submitter_id,
                    q: typeof q.q === 'string' ? q.q : undefined,
                    limit,
                    offset,
                };
                const rows = await svc.listRequests(listFilter, context ?? {});
                // `total` only when the caller pages — counting costs a
                // second query and unpaged callers don't need it.
                if (listFilter.limit != null && typeof svc.countRequests === 'function') {
                    const total = await svc.countRequests(listFilter, context ?? {});
                    res.json({ data: rows, total });
                    return;
                }
                res.json({ data: rows });
            } catch (error: any) {
                if (answerNotReady(res, error)) return;
                logError('[REST] List approval requests error:', error);
                res.status(500).json({ code: 'APPROVAL_REQUEST_LIST_FAILED', error: String(error?.message ?? error).slice(0, 500) });
            }
        },
        metadata: { summary: 'List approval requests', tags: ['approvals'] },
    });

    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/approvals/requests/:id`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const svc = await resolveService(environmentId, req);
                if (!svc) return respond501(res);
                const row = await readableRequestOr404(svc, req.params.id, context, res);
                if (!row) return;
                res.json(row);
            } catch (error: any) {
                if (answerNotReady(res, error)) return;
                // [#46607] An id the database cannot compare is a declared refusal, not a fault.
                if (handleApprovalError(res, error)) return;
                logError('[REST] Get approval request error:', error);
                res.status(500).json({ code: 'APPROVAL_REQUEST_GET_FAILED', error: String(error?.message ?? error).slice(0, 500) });
            }
        },
        metadata: { summary: 'Get an approval request by id', tags: ['approvals'] },
    });

    // [#26314] Is this record held by a locking approval — answered to every
    // caller who can read the record (#25934 ruling A), so a non-participant's
    // page shows the lock instead of offering an edit the server refuses.
    // `IApprovalService.getRecordLock` carries the rule: the record is read AS
    // THE CALLER, and an unreadable record answers `null`, the same as a
    // record id that does not exist — so this door answers both with the same
    // 404, and the payload is `{ locked }` plus, on a locked record only, its
    // `lockSource` — `'record'` (its own approval) or `'master'` (the record a
    // master-detail line belongs to; ruling 7148480184) — and nothing else
    // (`recordLockPayload`). Optional on the contract, so an implementation
    // without it answers 501, never a guess.
    //
    // DEPRECATED, with the page door below (ruling 7879734535): both answer as
    // published until the next protocol major removes them. The one lock read
    // is the data layer's (`record-lock-routes.ts`, ADR-0162 D9), which each
    // answer's headers name.
    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/approvals/records/:object/:recordId/lock`,
        handler: async (req: any, res: any) => {
            try {
                advertiseLockSuccessor(req, res);
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (refuseUnknownQueryParams(req, res, APPROVAL_RECORD_LOCK_PARAMS)) return;
                const svc = await resolveService(environmentId, req);
                if (!svc || typeof svc.getRecordLock !== 'function') return respond501(res);
                const { object, recordId } = req.params;
                const lock = await svc.getRecordLock(object, recordId, context ?? {});
                if (!lock) {
                    // One body for both causes, byte for byte: the sentence
                    // names neither the id nor why, so it cannot tell them apart.
                    sendEnvelopeError(res, 404, 'RECORD_NOT_FOUND', `No such '${object}' record`);
                    return;
                }
                sendOk(res, recordLockPayload(lock));
            } catch (error: any) {
                handleRouteError(res, error);
            }
        },
        metadata: { summary: 'Whether a record is held by a locking approval', tags: ['approvals'] },
    });

    // The lock of a PAGE of records, in one request: what a list asks before it
    // opens a cell editor, so moving through the rows sends no request per row.
    // Each entry is exactly the single-record door's answer for that id, as
    // the engine spells it (an id matched only under another spelling answers
    // `locked: null` here: the two doors keep different readability anchors
    // on purpose, seat ruling 7152650156 on #37151) —
    // `locked`, and `lockSource` on a locked row — the 404 folded to
    // `locked: null` (unreadable or missing, told apart by nothing); a service
    // without `getRecordLocks` answers 501, never one `getRecordLock` per id.
    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/approvals/records/:object/locks`,
        handler: async (req: any, res: any) => {
            try {
                advertiseLockSuccessor(req, res);
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (refuseUnknownQueryParams(req, res, APPROVAL_RECORD_LOCKS_PARAMS)) return;
                const read = readRecordLocksBody(req.body);
                if ('refusal' in read) {
                    sendEnvelopeError(res, 400, 'VALIDATION_ERROR', read.refusal);
                    return;
                }
                const svc = await resolveService(environmentId, req);
                if (!svc || typeof svc.getRecordLocks !== 'function') return respond501(res);
                const { object } = req.params;
                const answers = await svc.getRecordLocks(object, read.recordIds, context ?? {});
                sendOk(res, {
                    records: read.recordIds.map((recordId, index) => {
                        const answer = answers[index];
                        return answer ? { recordId, ...recordLockPayload(answer) } : { recordId, locked: null };
                    }),
                });
            } catch (error: any) {
                handleRouteError(res, error);
            }
        },
        metadata: { summary: 'Whether each of a page of records is held by a locking approval', tags: ['approvals'] },
    });

    // Record a decision on a node-driven request. Both branches funnel
    // through the contract's `decide()`, which finalizes the request and
    // resumes the owning flow run down the matching `approve` / `reject`
    // edge.
    //
    // On the `actorId` these routes forward (#3800): it is a HINT, not the
    // acting identity. The service pins the actor to the authenticated
    // caller and accepts a body value only when it can prove the caller
    // holds that identity — a slot keyed by a `type:value` literal or by
    // the caller's email, which the Console legitimately sends. It is
    // forwarded rather than dropped for exactly those cases; naming anyone
    // else is `FORBIDDEN` at the service, never here.
    //
    // [ADR-0165 D6] The decision context carries which credential admitted
    // the caller (`APPROVAL_DECIDER_CREDENTIAL`): a signed-in session or an
    // API key, as the shared request resolver told this server
    // (`__admittedBy`, set from `onAdmission`), never read from the request.
    // The service names it beside the decider, and a session's decision ends
    // the run's agent chain where a key's keeps it. The send-back (revise)
    // route below marks its context the same way. A context that says
    // neither is handed on unmarked, and the chain is kept.
    const decisionContextOf = (context: unknown): any => {
        const base = (context ?? {}) as Record<string, unknown>;
        const admittedBy = base.__admittedBy;
        const credential: DeciderCredential | undefined =
            admittedBy === 'session' ? 'session' : admittedBy === 'api_key' ? 'api_key' : undefined;
        return credential ? { ...base, [APPROVAL_DECIDER_CREDENTIAL]: credential } : base;
    };
    const decisionRoute = (decision: 'approve' | 'reject') => {
        this.routeManager.register({
            method: 'POST',
            path: `${dataPath}/approvals/requests/:id/${decision}`,
            handler: async (req: any, res: any) => {
                try {
                    const environmentId = isScoped ? req.params?.environmentId : undefined;
                    const context = await this.resolveExecCtx(environmentId, req);
                    if (this.enforceAuth(req, res, context)) return;
                    const svc = await resolveService(environmentId, req);
                    if (!svc) return respond501(res);
                    const body = req.body ?? {};
                    try {
                        const out = await svc.decide(req.params.id, {
                            decision,
                            actorId: body.actorId ?? body.actor_id ?? context?.userId,
                            comment: body.comment,
                            attachments: body.attachments,
                            // #3447 P2: author-declared decision outputs — the
                            // service validates keys against the node's
                            // `decisionOutputs` whitelist before any write.
                            outputs: body.outputs,
                        }, decisionContextOf(context));
                        res.json(out);
                    } catch (err: any) {
                        if (handleApprovalError(res, err)) return;
                        throw err;
                    }
                } catch (error: any) {
                    if (answerNotReady(res, error)) return;
                    logError(`[REST] ${decision} approval error:`, error);
                    res.status(500).json({ code: `APPROVAL_${decision.toUpperCase()}_FAILED`, error: String(error?.message ?? error).slice(0, 500) });
                }
            },
            metadata: { summary: `${decision[0].toUpperCase()}${decision.slice(1)} an approval request`, tags: ['approvals'] },
        });
    };
    decisionRoute('approve');
    decisionRoute('reject');

    // Recall — submitter withdraws a pending request. Mirrors the decision
    // routes' error mapping; the service enforces submitter-only access.
    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/approvals/requests/:id/recall`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const svc = await resolveService(environmentId, req);
                if (!svc || typeof svc.recall !== 'function') return respond501(res);
                const body = req.body ?? {};
                try {
                    const out = await svc.recall(req.params.id, {
                        actorId: body.actorId ?? body.actor_id ?? context?.userId,
                        comment: body.comment,
                    }, context ?? {});
                    res.json(out);
                } catch (err: any) {
                    if (handleApprovalError(res, err)) return;
                    throw err;
                }
            } catch (error: any) {
                if (answerNotReady(res, error)) return;
                logError('[REST] recall approval error:', error);
                res.status(500).json({ code: 'APPROVAL_RECALL_FAILED', error: String(error?.message ?? error).slice(0, 500) });
            }
        },
        metadata: { summary: 'Recall (withdraw) an approval request', tags: ['approvals'] },
    });

    // Send back for revision / resubmit (ADR-0044). Both move the flow (the
    // request finalizes `returned` and the run parks at a wait point; a
    // resubmit re-enters the approval node), so — like recall — they are
    // dedicated routes rather than thread interactions. The service enforces
    // access (send-back = a pending approver; resubmit = the submitter) and
    // returns the flow outcome (`autoRejected` / `resumed`) verbatim.
    const flowMoveRoute = (
        action: 'revise' | 'resubmit',
        invoke: (svc: any, id: string, body: any, context: any) => Promise<unknown>,
    ) => {
        this.routeManager.register({
            method: 'POST',
            path: `${dataPath}/approvals/requests/:id/${action}`,
            handler: async (req: any, res: any) => {
                try {
                    const environmentId = isScoped ? req.params?.environmentId : undefined;
                    const context = await this.resolveExecCtx(environmentId, req);
                    if (this.enforceAuth(req, res, context)) return;
                    const svc = await resolveService(environmentId, req);
                    if (!svc) return respond501(res);
                    const body = req.body ?? {};
                    try {
                        const out = await invoke(svc, req.params.id, body, context ?? {});
                        res.json(out);
                    } catch (err: any) {
                        if (handleApprovalError(res, err)) return;
                        throw err;
                    }
                } catch (error: any) {
                    if (answerNotReady(res, error)) return;
                    logError(`[REST] ${action} approval error:`, error);
                    res.status(500).json({ code: `APPROVAL_${action.toUpperCase()}_FAILED`, error: String(error?.message ?? error).slice(0, 500) });
                }
            },
            metadata: { summary: `${action} an approval request`, tags: ['approvals'] },
        });
    };
    flowMoveRoute('revise', (svc, id, body, context) => {
        if (typeof svc.sendBack !== 'function') throw new Error('VALIDATION_FAILED: revise is not supported');
        // [ADR-0165 D6] A send-back is marked as a decision is: a signed-in
        // sender's ends the run's agent chain, a key's keeps it.
        return svc.sendBack(id, {
            actorId: body.actorId ?? body.actor_id ?? context?.userId,
            comment: body.comment,
        }, decisionContextOf(context));
    });
    flowMoveRoute('resubmit', (svc, id, body, context) => {
        if (typeof svc.resubmit !== 'function') throw new Error('VALIDATION_FAILED: resubmit is not supported');
        return svc.resubmit(id, {
            actorId: body.actorId ?? body.actor_id ?? context?.userId,
            comment: body.comment,
        }, context);
    });

    // Thread interactions — reassign / remind / request-info / comment.
    // None of these move the flow; they update approver slots or the
    // audit thread. Registered generically: the service method enforces
    // the per-action permission (slot holder / submitter / participant).
    const threadRoute = (
        action: 'reassign' | 'remind' | 'request-info' | 'comment',
        invoke: (svc: any, id: string, body: any, context: any) => Promise<unknown>,
    ) => {
        this.routeManager.register({
            method: 'POST',
            path: `${dataPath}/approvals/requests/:id/${action}`,
            handler: async (req: any, res: any) => {
                try {
                    const environmentId = isScoped ? req.params?.environmentId : undefined;
                    const context = await this.resolveExecCtx(environmentId, req);
                    if (this.enforceAuth(req, res, context)) return;
                    const svc = await resolveService(environmentId, req);
                    if (!svc) return respond501(res);
                    const body = req.body ?? {};
                    try {
                        const out = await invoke(svc, req.params.id, body, context ?? {});
                        res.json(out);
                    } catch (err: any) {
                        if (handleApprovalError(res, err)) return;
                        throw err;
                    }
                } catch (error: any) {
                    if (answerNotReady(res, error)) return;
                    logError(`[REST] ${action} approval error:`, error);
                    res.status(500).json({ code: `APPROVAL_${action.toUpperCase().replace('-', '_')}_FAILED`, error: String(error?.message ?? error).slice(0, 500) });
                }
            },
            metadata: { summary: `${action} on an approval request`, tags: ['approvals'] },
        });
    };
    threadRoute('reassign', (svc, id, body, context) => {
        if (typeof svc.reassign !== 'function') throw new Error('VALIDATION_FAILED: reassign is not supported');
        return svc.reassign(id, {
            actorId: body.actorId ?? body.actor_id ?? context?.userId,
            to: body.to, from: body.from, comment: body.comment,
            handOver: body.handOver, seenApprovers: body.seenApprovers,
        }, context);
    });
    threadRoute('remind', (svc, id, body, context) => {
        if (typeof svc.remind !== 'function') throw new Error('VALIDATION_FAILED: remind is not supported');
        return svc.remind(id, {
            actorId: body.actorId ?? body.actor_id ?? context?.userId,
            comment: body.comment,
        }, context);
    });
    threadRoute('request-info', (svc, id, body, context) => {
        if (typeof svc.requestInfo !== 'function') throw new Error('VALIDATION_FAILED: request-info is not supported');
        return svc.requestInfo(id, {
            actorId: body.actorId ?? body.actor_id ?? context?.userId,
            comment: body.comment,
        }, context);
    });
    threadRoute('comment', (svc, id, body, context) => {
        if (typeof svc.comment !== 'function') throw new Error('VALIDATION_FAILED: comment is not supported');
        return svc.comment(id, {
            actorId: body.actorId ?? body.actor_id ?? context?.userId,
            comment: body.comment,
            attachments: body.attachments,
        }, context);
    });

    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/approvals/requests/:id/actions`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const svc = await resolveService(environmentId, req);
                if (!svc) return respond501(res);
                // The parent door's lookup and 404 first: an unknown id and a
                // request the caller cannot see are not an empty audit trail.
                if (!(await readableRequestOr404(svc, req.params.id, context, res))) return;
                const rows = await svc.listActions(req.params.id, context ?? {});
                res.json({ data: rows });
            } catch (error: any) {
                if (answerNotReady(res, error)) return;
                // [#46607] An id the database cannot compare is a declared refusal, not a fault.
                if (handleApprovalError(res, error)) return;
                logError('[REST] List approval actions error:', error);
                res.status(500).json({ code: 'APPROVAL_ACTIONS_FAILED', error: String(error?.message ?? error).slice(0, 500) });
            }
        },
        metadata: { summary: 'List actions (audit trail) for an approval request', tags: ['approvals'] },
    });
}
