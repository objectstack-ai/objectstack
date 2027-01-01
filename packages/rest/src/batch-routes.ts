// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23050 slice 2] The batch routes of `RestServer` — the cross-object
 * transactional `POST {basePath}/batch`, and the per-object
 * `POST /data/:object/batch`, `createMany`, `updateMany` and `deleteMany` —
 * moved out of `rest-server.ts` whole.
 *
 * A MOVE, not a redesign. The function below is the body of
 * `RestServer#registerBatchEndpoints` as it stood, re-indented one level and
 * otherwise unedited: the same routes, registered in the same order, behind
 * the same mount conditions, by the same handlers, answering the same bodies.
 *
 * ## How the moved body reaches the class
 *
 * The shape slice 1 set, repeated (`data-action-routes.ts`' header carries the
 * full reasoning). The class keeps its private `registerBatchEndpoints` — the
 * published `dist/*.d.ts` lists its name, docblock and position — and its body
 * is one {@link BatchRouteHost} literal plus `registerBatchEndpoints.call(host,
 * basePath)`. A method is handed over as a closure that calls it on the server
 * at call time, so a test double or spy set on the server is still the one the
 * body reaches.
 *
 * Each field was checked on its own, not inherited from slice 1's sentence:
 *
 * - `config`, `routeManager` and `protocol` go BY VALUE. The body reads each
 *   one only while registration runs (`crud` / `batch` off the config, the four
 *   mount conditions off the protocol, every `register` call), and the class
 *   assigns `config` and `protocol` only in its constructor. Its one
 *   `routeManager` reassignment wraps `registerMetadataEndpointsInner`, never
 *   this registrar.
 * - `objectQLProvider` goes as a GETTER. The cross-object door reads it at
 *   REQUEST time (`wiredEngineOrLoud(Boolean(this.objectQLProvider), …)`), and
 *   the field is not `readonly`, so a value copied at registration could part
 *   from it. The getter reads the field the handler read, when it read it.
 *
 * Module-level helpers stay in `rest-server.ts` and are imported from it;
 * `wiredEngineOrLoud` is exported there for this module, and the package entry
 * re-exports neither it nor `apiAccessDenialFromEnable`, so the published
 * surface does not move. `ServerScopedDataRequest` comes from
 * `data-action-routes.ts`, where slice 1 moved it.
 */

import type {
    CreateDataRequest,
    BatchDataRequest,
    CreateManyDataRequest,
    UpdateManyDataRequest,
    DeleteManyDataRequest,
} from '@objectstack/spec/api';
import { zodIssuesToFields } from '@objectstack/spec/api';
import type { DroppedFieldsEvent, ValidationAdvisoryEvent } from '@objectstack/spec/data';
import type { SaveReceipt, StoredSaveRecord } from '@objectstack/spec/contracts';
// The write-response rules (credential-class mask, `internal` omit) for
// the cross-object batch's direct-engine update arm.
import { engineStoresSaveOnce, isSaveUnitOver, omitInternalFieldsFromWriteResponse, runAsOneBatch, saveUnitOf } from '@objectstack/core';
// Managing API keys is a signed-in-session act: the rule every other data
// route of this server asks at `enforceApiAccess`, asked per op here because
// this route judges each op's object itself.
import { apiKeyManagementCredentialRefusal } from '@objectstack/core';
// The engine's own by-id predicates, which `ObjectQL.update` / `.delete`
// dispatch on — the cross-object batch's up-front id check asks them.
import { resolveEngineDeleteDispatch, resolveEngineUpdateDispatch } from '@objectstack/metadata-core';
import { applyDroppedFieldsHeader, handleRouteError, type RouteErrorOptions } from './error-response.js';

/**
 * [#32250, ADR-0150 D5] What the whole-request `/data` batch exits ask of the
 * error door: a write hook's package-scoped refusal (`409 RESOURCE_CONFLICT`)
 * carries its holders as `details.candidates`, as the single-record doors
 * answer it. The per-row reports carry them on each row's error instead
 * (`toRowApiError`, `@objectstack/metadata-protocol`).
 */
const PACKAGE_SCOPED_CANDIDATES: RouteErrorOptions = { packageScopedCandidates: true };
import { createRunLength, rowsTogetherOf } from './batch-create-runs.js';
import { lockVersionedRows, lockableVersionedRows } from './batch-version-lock.js';
import { withMisplacedAtomic } from './misplaced-atomic.js';
import type { ServerScopedDataRequest } from './data-action-routes.js';
import {
    apiAccessDenialFromEnable,
    versionTokenRefusal,
    wiredEngineOrLoud,
    type RestServer,
} from './rest-server.js';
import { earnedWriteDespiteStaleSummary } from './stale-summary-answer.js';
import { answeringFailedSave, operationRefusalStatus, repeatedBatchAnswer, repeatedSave, saveReceiptOf, saveSizeLimit } from './save-once.js';
import { sendError } from '@objectstack/types';

/**
 * The `RestServer` members {@link registerBatchEndpoints} reads — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 * See the module header for which field is a getter and why.
 */
export interface BatchRouteHost {
    readonly config: RestServer['config'];
    readonly routeManager: RestServer['routeManager'];
    readonly protocol: RestServer['protocol'];
    readonly objectQLProvider: RestServer['objectQLProvider'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveProtocol: RestServer['resolveProtocol'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    enforceAuth: RestServer['enforceAuth'];
    enforceApiAccess: RestServer['enforceApiAccess'];
    enforceBatchSize: RestServer['enforceBatchSize'];
    loadObjectItem: RestServer['loadObjectItem'];
}

/**
 * [#32604] Is `error` the engine's refusal to open a transaction it cannot roll
 * back (`transaction(cb, base, { require: true })` on a default driver that
 * fails `driverSupportsTransactions`, #5696)?
 *
 * Judged by the ADR-0112 `code`, as `TransactionUnsupportedError`'s own header
 * prescribes for a check that crosses a package boundary. The constant is
 * `TRANSACTION_UNSUPPORTED_CODE` in `@objectstack/objectql`, which this package
 * takes only as a dev dependency, so the registered string is compared here.
 */
function isTransactionUnsupportedRefusal(error: unknown): boolean {
    return (error as { code?: unknown } | null)?.code === 'ERR_TRANSACTION_UNSUPPORTED';
}

/** One operation of the cross-object batch, as the spec contract parses it. */
type CrossObjectBatchOp = {
    object: string;
    action: 'create' | 'update' | 'delete';
    id?: string;
    data?: Record<string, any>;
    /**
     * The single-record door's optimistic lock, per operation (update and
     * delete only; the spec refuses it on a create), judged before the first
     * op runs — see the route's version phase.
     */
    expectedVersion?: string;
};

/**
 * A field value of the form `{ $ref: <earlier op index> }`: an intra-batch
 * reference the cross-object batch resolves, inside the transaction, to that
 * op's created id. One spelling for the resolver and for the up-front id check,
 * so the check never judges a value the resolver would have replaced.
 */
function isBatchRef(value: unknown): value is { $ref: unknown } {
    return Boolean(value) && typeof value === 'object' && '$ref' in (value as object);
}

/**
 * The row an `update` / `delete` op of the cross-object batch addresses. The
 * up-front refusal and both write arms read it HERE, so the refusal cannot pass
 * an op that its arm then hands to the engine without an id.
 *
 * - `update`: `id`, else the payload's `data.id`. An `id` key that is present
 *   wins even when it names no row: it is refused, and the payload's id does
 *   not silently replace it.
 * - `delete`: `id` alone. The delete arm addresses `where: { id }` and never
 *   read `data.id`, which the spec declares as the create/update payload. The
 *   up-front check used to accept `data.id` for a delete anyway, and the op
 *   then reached the engine with no address at all.
 */
function batchOpRowAddress(op: CrossObjectBatchOp, data: Record<string, any> | undefined): unknown {
    return op.action === 'delete' ? op.id : (op.id ?? data?.id);
}

/**
 * Does this address name no row the engine could write? Such an op is refused
 * up front with the answer a missing id gets. Before, it reached `ql.update` /
 * `ql.delete`, whose `… requires an ID or options.multi=true` throw answered as
 * a 500.
 *
 * Judged by the engine's OWN by-id predicates (`resolveEngineUpdateDispatch` /
 * `resolveEngineDeleteDispatch`, the functions `ObjectQL.update` and
 * `ObjectQL.delete` dispatch on), never by a mirrored `if`. A by-id address is
 * a TRUTHY scalar. So `undefined`, `null`, `''`, `0`, a boolean, an object and
 * an array name no row. A whitespace string does name one: the engine looks it
 * up and answers 404 when no row has it. ⛔ This is not an id FORMAT check.
 *
 * A `{ $ref }` is not judged here. It is resolved inside the transaction, and
 * a reference to no earlier create is refused there (`BATCH_UNRESOLVED_REF`).
 */
function namesNoRow(action: 'update' | 'delete', address: unknown): boolean {
    if (isBatchRef(address)) return false;
    return action === 'delete'
        ? resolveEngineDeleteDispatch({ where: { id: address } }).kind !== 'by-id'
        : resolveEngineUpdateDispatch({ id: address }, undefined).kind !== 'by-id';
}

/**
 * [#43693] Answers `400 VALIDATION_FAILED` for the first row of a per-object
 * bulk request whose `expectedVersion` can never carry a version (empty or
 * blank), as the single-record door refuses it (`versionTokenRefusal`), and
 * says whether it did. Asked before any row runs, so a refused request wrote
 * nothing. The spec has already refused a non-string. A create has no version
 * to compare and ignores the key, so its rows are not asked.
 */
function refuseRowVersionToken(res: any, records: ReadonlyArray<{ expectedVersion?: string }>): boolean {
    for (const [index, record] of records.entries()) {
        const refusal = versionTokenRefusal(record.expectedVersion, `Record ${index}'s \`expectedVersion\``);
        if (!refusal) continue;
        sendError(res, 400, 'VALIDATION_FAILED', refusal, { details: { index } });
        return true;
    }
    return false;
}

/**
 * The HTTP status of a per-object bulk door's answer: `207 Multi-Status` when
 * any row failed, `200` when none did. The three doors that answer a per-row
 * report (`POST /data/:object/batch`, `/updateMany`, `/deleteMany`) ask it,
 * and the body is the same report either way.
 *
 * A report whose rows all failed used to answer `200 { success: false, … }`,
 * so a client that reads only the status counted a refused or rolled-back
 * batch as written. `207` names the outcome at the status line and keeps the
 * answer 2xx: the client SDK's shared `fetch` throws on any non-2xx and would
 * turn the per-row `results` into one thrown error, and the console's bulk
 * edit and bulk delete read those rows.
 *
 * Judged on the report's `failed` count, the field the protocol builds the
 * report's own `success` from. An atomic batch that rolled back reports every
 * row failed (`ROLLED_BACK` / the causal code / `NOT_ATTEMPTED`), so it answers
 * `207` too. A report without a numeric `failed` answers `200`, as before.
 *
 * `createMany` is not one of the three: it answers no per-row report, and a row
 * it refuses fails the whole call with that row's error status. The
 * cross-object `POST {basePath}/batch` is always atomic and answers a refusal
 * the same way, so neither door reaches this.
 */
function bulkReportStatus(report: unknown): 200 | 207 {
    const failed = (report as { failed?: unknown } | null | undefined)?.failed;
    return typeof failed === 'number' && failed > 0 ? 207 : 200;
}

/**
 * [#35726] The operation a refusal of the whole cross-object batch is FOR: its
 * position in the request's `operations` and the object that op named. It
 * rides the refusal body as `failedOperation`, beside `error` / `code` /
 * `userMessage`, so a caller that sent several ops can say which one failed:
 * the console's related-list add names the picked record at that index. A
 * refusal's own sentence names the record for a not-found or a permission
 * refusal, but a validation refusal names only the field.
 *
 * Present only when one op is the cause: an op refused up front for naming no
 * row, and an op that threw while the transaction ran (the engine's refusal of
 * that op, an unresolved `$ref`, a fault). Absent on a refusal of the request
 * as a whole (schema, `atomic: false`, size, no transaction), on an
 * object-level gate (API exposure, the API-key management rule: judged once per
 * object and action, so no single op is the cause), and on a failure after the
 * last op ran. Additive: the success body and the all-or-none outcome do not
 * change (ADR-0119 D4); nothing is written either way.
 */
type FailedBatchOperation = { index: number; object: string };

/**
 * Register batch operation endpoints — `RestServer#registerBatchEndpoints`'
 * body, called by that method with the server as `this`. The method's own
 * docblock, which the published declaration carries, names it.
 */
export function registerBatchEndpoints(this: BatchRouteHost, basePath: string): void {
    const { crud, batch } = this.config;
    const dataPath = `${basePath}${crud.dataPrefix}`;
    const isScoped = basePath.includes('/environments/:environmentId');

    const operations = batch.operations;
    // [#3939] One cap, read once, applied by every bulk route below via
    // {@link enforceBatchSize} — see that method for why it lives here and
    // not in the Zod schemas.
    const maxBatch = batch.maxBatchSize;

    // POST /batch — cross-object transactional batch (issue #1604 / ADR-0034).
    // Runs heterogeneous create/update/delete across objects in ONE engine
    // transaction (commit all or roll back all). Intra-batch references: a
    // field value of `{ $ref: <earlier op index> }` resolves to that op's
    // created id, so a child can reference its parent (master-detail). The
    // request is validated against the spec contract, and each op is gated by
    // the SAME per-object API-exposure rules (enable.apiEnabled / apiMethods)
    // as the single-record routes before any transaction is opened.
    this.routeManager.register({
        method: 'POST',
        path: `${basePath}/batch`,
        handler: async (req: any, res: any) => {
            // [#35726] The op being run when a throw left the transaction; see
            // {@link FailedBatchOperation}.
            let failedOperation: FailedBatchOperation | undefined;
            // [#44544] The save runs in a short transaction, if in any; and it has begun.
            let inShortTransaction = false;
            let entered = false;
            // [#42729] Set only while the version phase runs: its refusal is
            // the single-record door's, so it is answered for the op's object
            // as `PATCH` / `DELETE /data/:object/:id` answer it (`object` in
            // the 409 body), plus `failedOperation`.
            let versionPhaseObject: string | undefined;
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                // [#18559] The engine seam, reached the way its two SIBLING
                // consumers of this same slot already reach it —
                // `wiredEngineOrLoud` — so "no engine is wired" and "the
                // engine WAS wired and could not be resolved" stay two facts
                // instead of being told apart only by accident. The retired
                // spelling this replaces was a plain read:
                //
                //     this.objectQLProvider ? await this.objectQLProvider(environmentId) : undefined
                //
                // ⚠️ It did NOT re-collapse them — that is why this is not a
                // regression and was not a blocker for #14251's decidable
                // test. A rejection escaped the plain read, missed the 501
                // arm below (which tests `!ql || typeof ql.transaction !==
                // 'function'`, and a rejection never reaches it), and was
                // caught by this handler's GENERIC outer catch
                // (`handleRouteError`). So the two facts did differ on the
                // wire — 500 INTERNAL_ERROR against 501 NOT_IMPLEMENTED —
                // but through a catch-all that knows nothing about this
                // seam, at a status this slot's other two consumers do not
                // use for the same fact.
                //
                // ⭐ What decided it, measured on a real `RestServer` over a
                // real `ObjectKernel` rather than argued: THIS DOOR ALREADY
                // ANSWERS 503 on the single-kernel wiring. There
                // `computeExecCtx` takes its PROVIDER branch, which is
                // `wiredEngineOrLoud`, and raises before this line runs. The
                // 500 was reachable only on the MULTI-KERNEL wiring, where
                // the gate's kernel branch absorbs by design (see
                // `wiredEngineOrLoud`'s RESIDUE note) and hands the engine
                // question down to this line:
                //
                // | wiring, engine wired and FAILING | before | after |
                // |:--|:--|:--|
                // | single-kernel (gate raises first)| 503    | 503 — unchanged |
                // | multi-kernel (gate absorbs)      | **500**| **503** |
                //
                // ⇒ the repair does not choose a new wire answer for this
                // door; it removes a WIRING-DEPENDENT divergence, leaving
                // the answer this door already gave on the composition the
                // open core boots.
                //
                // ⛔ NOT `seamOrUndefined`. That helper SWALLOWS, and its own
                // docblock forbids routing the data-engine seam back through
                // it "to make the seams uniform".
                //
                // The wiring fact is the provider's PRESENCE, asked once and
                // never inferred from what it returned, so both ABSENCE
                // shapes reach the 501 below byte-for-byte as before: no
                // provider wired at all, and a provider that RESOLVES
                // `undefined`, which is the seam contract declaring absence
                // rather than failing. `wiredEngineOrLoud` also invokes the
                // provider SYNCHRONOUSLY, so a host wiring a non-`async`
                // provider — which the seam's declared type cannot prevent —
                // reaches the same answer as one that rejects (commit add6a1b1c).
                //
                // [#30218] The engine is the REQUEST's environment's, through
                // the shared resolver: the scoped param, else the host's
                // resolver for a hostname-routed request. The raw `undefined`
                // of the unscoped mount, and a provider that ignored the id,
                // opened a hosted environment's transaction on the host
                // kernel's engine while the create ops went to the
                // environment's protocol.
                const ql = await wiredEngineOrLoud(
                    Boolean(this.objectQLProvider),
                    async () => this.objectQLProvider!(await this.resolveRequestEnvironmentId(environmentId, req)),
                );
                // [#32604] One body for both "no transaction" answers: below, and the engine's refusal on a driver that cannot roll back.
                const refuseNoTransaction = () => { res.status(501).json({ error: 'Transactional batch not supported by this runtime', code: 'NOT_IMPLEMENTED' }); };
                // [#44542] `transaction()`, or a short one where the driver has only that (ADR-0119 D4).
                if (!saveUnitOf(ql)) {
                    // Typed like every other 501 on this server (clone/search,
                    // #4067) so a client can key on the code, not the prose.
                    refuseNoTransaction();
                    return;
                }

                // Validate the request against the spec contract (Zod-First).
                const { CrossObjectBatchRequestSchema } = await import('@objectstack/spec/api');
                const batchInput = req.body ?? {};
                const parsed = (CrossObjectBatchRequestSchema as any).safeParse(batchInput);
                if (!parsed.success) {
                    // ADR-0114 D3: Zod is mapped at the boundary, never passed
                    // through — the same `fields[]` every per-object batch door
                    // below answers, so a client reads one refusal shape.
                    res.status(400).json({
                        error: 'Invalid batch request',
                        code: 'VALIDATION_FAILED',
                        fields: zodIssuesToFields(parsed.error?.issues, batchInput),
                    });
                    return;
                }
                const ops: CrossObjectBatchOp[] = parsed.data.operations;
                // All-or-nothing by construction: refuse a request that asks for
                // non-atomic semantics rather than silently applying atomically
                // (honest contract). Per-object partial batches use the
                // POST /data/:object/batch route instead.
                if (parsed.data.atomic === false) {
                    res.status(400).json({ error: 'Cross-object batch is always atomic; use POST /data/:object/batch for non-atomic per-object batches', code: 'BATCH_NOT_ATOMIC' });
                    return;
                }
                if (ops.length === 0) { res.json({ results: [] }); return; }
                // [#3939] Same check, same envelope as every other bulk route
                // now — this one used to be the only one that capped at all,
                // and it answered without a `code` for clients to key on.
                if (this.enforceBatchSize(res, ops.length, saveSizeLimit(ql, maxBatch))) return;
                // [#44544] The caller's key for this save, where a repeat is told apart.
                const named = saveReceiptOf(req, res, ql, context, ['POST /batch', ops]);
                if (named === 'refused') return;
                inShortTransaction = engineStoresSaveOnce(ql);

                // update/delete need a target id — the schema can't express this
                // conditionally, so surface it as a 400 up front. "Missing" is
                // the address the op's arm would hand the engine naming no row
                // (`namesNoRow`): a blank id gets the answer an absent one does.
                for (const [index, op] of ops.entries()) {
                    if ((op.action === 'update' || op.action === 'delete') && namesNoRow(op.action, batchOpRowAddress(op, op.data))) {
                        res.status(400).json({
                            error: `Operation '${op.action}' on '${op.object}' requires an id`,
                            code: 'VALIDATION_FAILED',
                            failedOperation: { index, object: op.object } satisfies FailedBatchOperation,
                        });
                        return;
                    }
                }

                // An `expectedVersion` that can never carry a version (empty or
                // blank) is refused as the single-record door refuses it
                // (`versionTokenRefusal`), before the transaction opens. The
                // spec has already refused a non-string and a token on a create.
                // An op whose row is a `{ $ref }` addresses a record this batch
                // creates, which has no version the caller could have read.
                for (const [index, op] of ops.entries()) {
                    const refusal = versionTokenRefusal(op.expectedVersion, `Operation ${index}'s \`expectedVersion\``)
                        ?? (op.expectedVersion !== undefined && isBatchRef(batchOpRowAddress(op, op.data))
                            ? `Operation ${index}'s \`expectedVersion\` addresses a record this batch creates, which has no stored version to compare: drop the token`
                            : undefined);
                    if (refusal) {
                        // The declared envelope (#3843): the op it names rides in `error.details`.
                        sendError(res, 400, 'VALIDATION_FAILED', refusal, {
                            details: { failedOperation: { index, object: op.object } satisfies FailedBatchOperation },
                        });
                        return;
                    }
                }

                // Enforce object-level API exposure (enable.apiEnabled /
                // apiMethods) for EVERY op BEFORE opening the transaction — the
                // batch write surface must honour the same per-object gate as the
                // single-record routes (ADR-0049 / #1889). Each distinct object
                // is read once; each distinct (object, action) is checked once.
                //
                // [#27899] Read through the single-record routes' own read
                // (`loadObjectItem`), so an op is judged on the object the data
                // door serves for its name: a legacy `ns__short` object named by
                // its short name is that object, as `registry.getObject`
                // resolves it. The object LIST keyed by declared name found
                // nothing under the short name, and the op passed on as unknown
                // to an engine that does resolve it.
                const p = await this.resolveProtocol(environmentId, req);
                // [#42729] A protocol that cannot judge a version refuses a
                // versioned batch rather than run it unguarded: the caller asked
                // for a conditional write.
                if (typeof p.assertRecordVersion !== 'function' && ops.some((op) => op.expectedVersion !== undefined)) {
                    sendError(res, 501, 'NOT_IMPLEMENTED', 'This runtime cannot check expectedVersion on a batch operation: send the batch without it, or save each record through its own door with If-Match');
                    return;
                }
                const objects = new Map<string, any>();
                const checked = new Set<string>();
                for (const op of ops) {
                    const key = `${op.object}\u0000${op.action}`;
                    if (checked.has(key)) continue;
                    checked.add(key);
                    if (!objects.has(op.object)) objects.set(op.object, await this.loadObjectItem(p, environmentId, op.object));
                    const obj = objects.get(op.object);
                    if (!obj) continue; // unknown object → surfaced by the op inside the tx
                    // [#3391] Cross-object batch is a bulk surface: gate each op
                    // as `bulk ∧ child(op.action)` — the object must grant the
                    // `bulk` primitive AND the specific write it performs.
                    const denial = apiAccessDenialFromEnable(obj.enable, op.object, 'bulk', { bulkChild: op.action });
                    if (denial) { res.status(operationRefusalStatus(denial.status, inShortTransaction)).json(denial.body); return; }
                }

                // A write to `sys_api_key` from a request an API key
                // authenticated is refused `403 PERMISSION_DENIED`, as on every
                // single-object route (`enforceApiAccess`): after the exposure
                // verdict above, so an op the object does not expose keeps its
                // `405`, and before the transaction opens.
                for (const op of ops) {
                    const credentialRefusal = apiKeyManagementCredentialRefusal({
                        object: op.object,
                        operation: 'bulk',
                        credential: (context as { __admittedBy?: 'api_key' | 'session' } | undefined)?.__admittedBy,
                    });
                    if (credentialRefusal) { handleRouteError(res, credentialRefusal, op.object); return; }
                }

                // Resolve `{ $ref: <opIndex> }` values against results collected
                // so far. A ref MUST point at an earlier create whose id is known;
                // anything else is a 400 (never a silent null FK).
                const resolveRefs = (data: any, out: any[]): any => {
                    if (!data || typeof data !== 'object') return data;
                    const result: any = Array.isArray(data) ? [] : {};
                    for (const [k, v] of Object.entries(data)) {
                        if (isBatchRef(v)) {
                            const idx = v.$ref;
                            const ref = typeof idx === 'number' ? out[idx] : undefined;
                            const refId = ref && (ref.id ?? ref._id);
                            if (refId == null) {
                                const err: any = new Error(`Unresolved $ref ${JSON.stringify(idx)} on field '${k}' — must reference an earlier create in the same batch`);
                                err.status = 400;
                                err.code = 'BATCH_UNRESOLVED_REF';
                                throw err;
                            }
                            result[k] = refId;
                        } else {
                            result[k] = v;
                        }
                    }
                    return result;
                };

                // [#3794] Write-observability on THIS surface too. The engine
                // strips `readonly` / `readonlyWhen` writes silently, and every
                // other write path already reports what it dropped (#3431/#3455)
                // — but this one did not, and it is precisely the path the
                // console's record form takes for a master-detail save. Result:
                // a user edited a `readonlyWhen`-locked field, got "updated
                // successfully", and the value never changed with nothing said
                // (#3794 problem 2). Each event is tagged with its operation
                // index, since `results` entries are bare record echoes with no
                // envelope to hang a per-row list on.
                const dropped: Array<DroppedFieldsEvent & { index: number }> = [];
                // [#45421] What a hook on an op's write told the person who
                // saves (`ctx.notice`), a parent's and a child's alike. One per
                // op, the last message winning, as `createData` / `updateData`
                // answer it on the single-record door; beside `results` for the
                // same reason as `dropped`.
                const notices = new Map<number, string>();
                // [#45523] The advisory (`warning` / `info`) validation-rule
                // hits of each op, which `createData` / `updateData` answer as
                // `warnings`. A hit is reported before the driver write, so it
                // is answered only once the whole batch has committed.
                const warnings: Array<ValidationAdvisoryEvent & { index: number }> = [];
                // [#32604] `{ require: true }` (#5696, ADR-0119 D1): this batch is
                // all-or-nothing by construction, so it must never take the
                // engine's declared degrade. Without it, a default driver that
                // cannot roll back (no `beginTransaction`, or one inherited and
                // denied by `supports.transactionsUnsupported`, as `TursoDriver`
                // declares on its remote transport) ran this callback with no
                // transaction: a later op's failure left the earlier ops' rows
                // in place under a route that promises atomicity. The engine now
                // refuses BEFORE the callback runs, and the refusal answers the
                // same typed 501 as an engine without `transaction()` above.
                // Discovery's `transactionalBatch` reads the same default driver
                // through the same predicate (`engineCanSaveWhole` →
                // `driverSupportsTransactions`, or a short transaction), so the advertisement and this
                // refusal agree wherever a default driver resolves. With none
                // resolved, discovery still says `true` and this answers 501:
                // the refusal side, so nothing is written.
                //
                // `entered` keeps the mapping to the engine's own up-front
                // refusal: an error carrying that code from inside the callback
                // is not "this runtime cannot roll back", and keeps its own answer.
                // [#43202] Asked as the caller, and before the transaction opens
                // (`batch-version-lock.ts`): which versioned rows it may lock.
                const lockable = await lockableVersionedRows(
                    ql,
                    ops.filter((op) => op.expectedVersion !== undefined)
                        .map((op) => ({ object: op.object, id: String(batchOpRowAddress(op, op.data)) })),
                    context,
                );
                const stored: StoredSaveRecord[] = [];
                // Which creates in a row one insert may store (`batch-create-runs.ts`):
                // asked here, before the save opens its transaction. The engine sees a
                // rule read the total only while it puts the roll-ups off, below.
                let rowsTogether = typeof p.createRowsData === 'function' && typeof ql.rowsSavedTogether === 'function' && typeof ql.deferSummaryRecompute === 'function'
                    ? rowsTogetherOf(ops, (object, beside) => ql.rowsSavedTogether!(object, beside))
                    : undefined;
                let storedTogether = false;
                let refusedInside = false;
                // [#46004] The refusal of a hook with `batch: true`, of lines
                // stored together. Such a hook can refuse what only the lines
                // together show (two that are the same), so one by one the save
                // may pass, and is refused all the same (`runOnce`).
                let batchHookRefused = false;
                let standing: { refusal: unknown } | undefined;
                const openSave = saveUnitOf(ql, named && { ...named, records: () => stored })!;
                const runOps = async (trxCtx: any): Promise<any[]> => {
                    entered = true;
                    // A second run answers for itself alone.
                    for (const told of [dropped, warnings, stored]) told.length = 0;
                    notices.clear();
                    // [#42729] The version phase: every operation that carries
                    // `expectedVersion` is judged by the protocol's comparison
                    // (`assertRecordVersion`, the `assertVersionMatch` that
                    // `PATCH` / `DELETE` also ask with `If-Match`) BEFORE the
                    // first operation writes, inside this transaction. So a token is judged against the record
                    // as it stood when the batch began: an earlier op of this
                    // batch that moves a later op's record (a line write that
                    // recomputes its header's roll-up, a header written last
                    // because it closes the record) is the batch's own write,
                    // not another writer's. A stale token throws the protocol's
                    // `ConcurrentUpdateError` out of the transaction, which the
                    // catch answers 409 CONCURRENT_UPDATE (`currentVersion`,
                    // `currentRecord`) naming the op, and nothing is written.
                    // [#43202] The rows the caller can read are locked first,
                    // all of them, and held until this transaction ends: of N
                    // batches holding one version, one commits and the others
                    // read what it left and answer 409 (`batch-version-lock.ts`
                    // says why all before the first comparison, and which
                    // drivers cannot lock). Do not trade the locks for a per-op
                    // `expect` on the writes below: the roll-up above would make
                    // it refuse the batch's own header write.
                    await lockVersionedRows(ql, lockable, trxCtx?.transaction);
                    for (const [index, op] of ops.entries()) {
                        if (op.expectedVersion === undefined) continue;
                        failedOperation = { index, object: op.object };
                        versionPhaseObject = op.object;
                        await p.assertRecordVersion!({
                            object: op.object,
                            id: String(batchOpRowAddress(op, op.data)),
                            expectedVersion: op.expectedVersion,
                            context: trxCtx,
                        });
                    }
                    versionPhaseObject = undefined;
                    const out: any[] = [];
                    // What one create answers with, whichever insert stored it.
                    const answerCreated = (index: number, created: any): void => {
                        for (const e of (created?.droppedFields ?? []) as DroppedFieldsEvent[]) dropped.push({ ...e, index });
                        for (const e of (created?.warnings ?? []) as ValidationAdvisoryEvent[]) warnings.push({ ...e, index });
                        if (created?.notice) notices.set(index, created.notice);
                        out.push(created?.record);
                        stored.push({ object: ops[index]!.object, id: String(created?.record?.id ?? created?.id ?? ''), action: 'create' });
                    };
                    for (let index = 0; index < ops.length; index++) {
                        const op = ops[index]!;
                        failedOperation = { index, object: op.object };
                        const run = createRunLength(ops, index, rowsTogether);
                        if (run > 1) {
                            storedTogether = true;
                            const records = ops.slice(index, index + run).map((each) => resolveRefs(each.data, out));
                            const created = await p.createRowsData!({
                                object: op.object, records, context: trxCtx, onBatchHookRefusal: () => { batchHookRefused = true; },
                            });
                            created.forEach((row, i) => { answerCreated(index + i, row); });
                            index += run - 1;
                            continue;
                        }
                        const data = resolveRefs(op.data, out);
                        const wrote = (id: unknown) => { stored.push({ object: op.object, id: String(id ?? ''), action: op.action }); };
                        if (op.action === 'create') {
                            // [#3835] Go through the protocol's create ingress —
                            // the SAME one `POST /data/:object` uses — rather than
                            // calling `ql.insert` directly. When this was written the
                            // #3043 static-`readonly` strip lived at that ingress and
                            // a direct `ql.insert` bypassed it, so `readonly` meant
                            // two different things on two create paths. Since the
                            // maintainer ruling of 2026-09-03 (option C, #14147) the
                            // strip runs inside `engine.insert` for every non-system
                            // caller, so both routes are stripped identically, and the
                            // platform-object carve-out (a `sys_`/`managedBy` object's
                            // own guard must REJECT a forged value, not silently
                            // swallow it) is the engine's as well. The routing stands
                            // on what the ingress still owns: the #3770 object-
                            // existence gate, the #7823 `internal: true` response
                            // strip and the `droppedFields` relay — one create
                            // ingress, one response contract, and a future change to
                            // its policy covers the batch for free. `trxCtx` carries
                            // the caller's context (including `isSystem`) plus the
                            // open transaction, so the engine's strip decides exactly
                            // as it does on the single route and the insert still
                            // joins this transaction.
                            const batchCreateRequest: ServerScopedDataRequest<CreateDataRequest> = {
                                object: op.object, data, context: trxCtx,
                            };
                            const created: any = await p.createData(batchCreateRequest);
                            answerCreated(index, created);
                        } else if (op.action === 'update') {
                            // Update needs no ingress detour for the WRITE half:
                            // the engine enforces both static `readonly` (#2948)
                            // and `readonlyWhen` (#3042) on its own update path,
                            // and reports them through this listener.
                            const onFieldsDropped = (e: DroppedFieldsEvent) => { dropped.push({ ...e, index }); };
                            const onNotice = (message: unknown) => { if (typeof message === 'string' && message.trim() !== '') notices.set(index, message); };
                            const onValidationAdvisory = (e: ValidationAdvisoryEvent) => { warnings.push({ ...e, index }); };
                            const id = batchOpRowAddress(op, data);
                            const updated = await ql.update(op.object, { ...data, id }, { context: trxCtx, onFieldsDropped, onValidationAdvisory, onNotice });
                            // [#7823] …but the RESPONSE half moved to the ingress
                            // (A-prime ruling, 2026-08-13): the engine keeps its
                            // write results whole, so this direct-`ql.update`
                            // mouth applies the shared write-response rules
                            // itself (credential-class mask, then `internal`
                            // omit) before the row rides `results` out. Called
                            // from `@objectstack/core` directly — never through
                            // an optional protocol method, which a protocol
                            // without it would skip silently. FAIL CLOSED: with
                            // no registered schema to judge the fields by, only
                            // the id is echoed.
                            wrote(id);
                            const updateSchema = (ql as any).registry?.getObject?.(op.object);
                            if (!updateSchema) {
                                out.push(updated && typeof updated === 'object' ? { id: (updated as any).id ?? id } : updated);
                            } else {
                                omitInternalFieldsFromWriteResponse(updateSchema, updated);
                                out.push(updated);
                            }
                        } else { // 'delete'
                            out.push(await ql.delete(op.object, { where: { id: batchOpRowAddress(op, data) }, context: trxCtx }));
                            wrote(batchOpRowAddress(op, data));
                        }
                    }
                    // Every op ran: a failure from here on (the roll-up
                    // recompute, the commit) is no one op's.
                    failedOperation = undefined;
                    return out;
                };
                // [#44239] One roll-up batch: a header saved with ten lines
                // recomputes its totals once, before the commit, where each
                // line used to pay a recompute. `readsCurrent` keeps every
                // answer what it was: an op, a hook, a filter or a sharing
                // check that reads a total in the middle finds it current
                // (the engine contract says when it recomputes early). A recompute that fails at
                // the end leaves the transaction as an op's throw does, so
                // the batch rolls back and the answer names no operation.
                // Optional on the contract: an engine without the member
                // recomputes after each op, the same values.
                const runOnce = async (trxCtx: any): Promise<any[]> => {
                    try {
                        const out = typeof ql.deferSummaryRecompute === 'function'
                            ? await ql.deferSummaryRecompute(() => runOps(trxCtx), { readsCurrent: true })
                            : await runOps(trxCtx);
                        // Thrown inside the unit, so all of this run is rolled back too.
                        // It names no operation: it is about the lines together.
                        if (standing) throw standing.refusal;
                        return out;
                    } catch (error: unknown) {
                        refusedInside = true;
                        throw error;
                    }
                };
                let results: any[];
                // Who owns this unit: with none open, the engine opens it and
                // commits or rolls it back itself; inside a unit an outer
                // caller opened, the engine JOINS it (ADR-0067 D2) and that
                // caller decides commit or rollback, for these ops' writes too.
                // It is opened here, not through the metadata protocol's
                // overlay-cache guard, and needs none: no op can write a
                // `sys_metadata` row (that object exposes `get` and `list`
                // only, refused above before the unit opens), so its rollback
                // never takes back a metadata write a cached read still serves.
                // `rest-batch-no-rollback-driver.test.ts` pins both halves.
                const save = (): Promise<any[]> => openSave(runOnce, context, { require: true });
                try {
                    // [#46292] One batch for the engine's calls, the second run's too.
                    results = await runAsOneBatch(() => save().catch((error: unknown) => {
                        // Refused with rows stored together: the refusal may name
                        // no operation, or the wrong one. All of it is rolled back,
                        // so the save runs again one by one, and that is the answer.
                        // ⛔ Not when the commit failed: that save may be stored.
                        if (!storedTogether || !refusedInside || isSaveUnitOver(error)) throw error;
                        rowsTogether = undefined;
                        if (batchHookRefused) standing = { refusal: error };
                        return save();
                    }));
                } catch (error: unknown) {
                    if (!entered && isTransactionUnsupportedRefusal(error)) {
                        refuseNoTransaction();
                        return;
                    }
                    const first = repeatedSave(res, error);
                    if (first) {
                        res.json({ results: first.map(({ id }) => ({ id })) });
                        return;
                    }
                    throw error;
                }

                const answer = {
                    results,
                    ...(dropped.length > 0 ? { droppedFields: dropped } : {}),
                    ...(warnings.length > 0 ? { warnings } : {}),
                    ...(notices.size > 0 ? { notices: Array.from(notices, ([index, notice]) => ({ index, notice })) } : {}),
                };
                // [#3431] The ops' strips in the header too: one token per
                // field and reason, the union across ops (the header names no
                // op or object); the body keeps each op's event with its index.
                applyDroppedFieldsHeader(res, answer);
                res.json(answer);
            } catch (error: any) {
                // Log only genuine server faults; client 4xx (validation,
                // unresolved ref, atomic rollback of a bad op) are expected.
                // This site used to judge on `status >= 500` alone, which
                // also swallowed the un-coded 400 `mapDataError` degrades an
                // UNRECOGNISED error to — a handler `TypeError` inside a
                // batch transaction vanished here. The shared predicate
                // keeps that one loud while staying quiet on the coded 4xx.
                // [#32250] A package-scoped refusal names its candidates
                // (`details.candidates`), as on every `/data` door.
                // [#35726] An op's own failure names that op (`failedOperation`).
                handleRouteError(answeringFailedSave(res, error, failedOperation, entered && inShortTransaction), error, versionPhaseObject, PACKAGE_SCOPED_CANDIDATES);
            }
        },
        metadata: {
            summary: 'Cross-object transactional batch (atomic create/update/delete across objects)',
            tags: ['data', 'batch'],
        },
    });

    // POST /data/:object/batch - Generic batch endpoint
    if (batch.enableBatchEndpoint && this.protocol.batchData) {
        this.routeManager.register({
            method: 'POST',
            path: `${dataPath}/:object/batch`,
            handler: async (req: any, res: any) => {
                try {
                    const environmentId = isScoped ? req.params?.environmentId : undefined;
                    const p = await this.resolveProtocol(environmentId, req);
                    const context = await this.resolveExecCtx(environmentId, req);
                    if (this.enforceAuth(req, res, context)) return;
                    // [#3391] bulk ∧ child(body.operation) — the object must grant
                    // the `bulk` primitive AND the batched write kind.
                    if (await this.enforceApiAccess(req, res, p, environmentId, 'bulk', context, { bulkChild: req.body?.operation })) return;
                    // [#3899] Validate against the declared contract
                    // (`BatchUpdateRequestSchema`, catalog `requestSchema`) —
                    // this route used to hand the body straight to the
                    // protocol, so `{ operation: 'updat', records: {} }`
                    // reached the engine as-is. Validation only: the ORIGINAL
                    // body is forwarded, not the parse output, so
                    // `BatchOptionsSchema`'s defaults (e.g. `atomic: true`)
                    // are not injected into a request that never sent them.
                    const { BatchUpdateRequestSchema } = await import('@objectstack/spec/api');
                    const batchInput = req.body ?? {};
                    const parsedBatch = (BatchUpdateRequestSchema as any).safeParse(batchInput);
                    if (!parsedBatch.success) {
                        // [#47192] A `matchFields` in a place that does not read it
                        // carries the code and the sentence the protocol answers it
                        // with, and is answered the way the protocol's refusal is.
                        const issues = parsedBatch.error.issues;
                        if (issues.every((issue: any) => issue.params?.code === 'INVALID_REQUEST')) {
                            throw Object.assign(new Error(issues[0].message), { code: 'INVALID_REQUEST', status: 400 });
                        }
                        res.status(400).json({
                            error: 'Invalid batch request',
                            code: 'VALIDATION_FAILED',
                            fields: zodIssuesToFields(parsedBatch.error?.issues, batchInput),
                            object: req.params?.object,
                        });
                        return;
                    }
                    // [#44544] An atomic batch is one save, with a save's size
                    // limit and the caller's key for it.
                    const engine = parsedBatch.data.options?.atomic === true && this.objectQLProvider
                        ? await wiredEngineOrLoud(true, async () => this.objectQLProvider!(await this.resolveRequestEnvironmentId(environmentId, req)))
                        : undefined;
                    // [#3939] Cap AFTER the shape check, so a caller gets the
                    // more specific answer first.
                    if (this.enforceBatchSize(res, parsedBatch.data.records.length, saveSizeLimit(engine, maxBatch), req.params?.object)) return;
                    if (parsedBatch.data.operation !== 'create' && refuseRowVersionToken(res, parsedBatch.data.records)) return;
                    const receipt = saveReceiptOf(req, res, engine, context, ['POST /data/:object/batch', req.params.object, req.body]);
                    if (receipt === 'refused') return;
                    // `receipt` is for the platform's own protocol. Another
                    // implementation that ignores it stores a repeat again.
                    const batchRequest: ServerScopedDataRequest<BatchDataRequest> & { receipt?: SaveReceipt } = {
                        object: req.params.object,
                        request: req.body,
                        ...(receipt ? { receipt } : {}),
                        ...(environmentId ? { environmentId } : {}),
                        ...(context ? { context } : {}),
                    };
                    const result = await p.batchData!(batchRequest);
                    // [#3431] Each row's strips (`results[i].droppedFields`) in
                    // the header too, as their union; the body keeps each row's.
                    applyDroppedFieldsHeader(res, result, (result as { results?: unknown[] } | null)?.results);
                    res.status(bulkReportStatus(result)).json(result);
                } catch (error: any) {
                    const first = repeatedSave(res, error);
                    if (first) {
                        res.json(repeatedBatchAnswer(first, req.body?.operation));
                        return;
                    }
                    handleRouteError(answeringFailedSave(res, error), error, req.params?.object);
                }
            },
            metadata: {
                summary: 'Batch operations',
                tags: ['data', 'batch'],
            },
        });
    }

    // POST /data/:object/createMany - Bulk create
    if (operations.createMany && this.protocol.createManyData) {
        this.routeManager.register({
            method: 'POST',
            path: `${dataPath}/:object/createMany`,
            handler: async (req: any, res: any) => {
                try {
                    const environmentId = isScoped ? req.params?.environmentId : undefined;
                    const p = await this.resolveProtocol(environmentId, req);
                    const context = await this.resolveExecCtx(environmentId, req);
                    if (this.enforceAuth(req, res, context)) return;
                    // [#3391] bulk ∧ create — createMany requires the `bulk` primitive.
                    if (await this.enforceApiAccess(req, res, p, environmentId, 'bulk', context, { bulkChild: 'create' })) return;
                    // [#3899] Body IS the records array on this route (what
                    // `client.data.createMany` posts). Validate the assembled
                    // protocol request (`CreateManyDataRequestSchema`, catalog
                    // `requestSchema`) so `{ records: [...] }` — updateMany's
                    // envelope, an easy cross-route slip — or any other
                    // non-array body 400s instead of reaching the engine as a
                    // single garbage "record".
                    const { CreateManyDataRequestSchema } = await import('@objectstack/spec/api');
                    const createManyInput = { object: req.params.object, records: req.body ?? [] };
                    const parsedCreateMany = (CreateManyDataRequestSchema as any).safeParse(createManyInput);
                    if (!parsedCreateMany.success) {
                        res.status(400).json({
                            error: 'Invalid createMany request — the body must be a JSON array of record objects',
                            code: 'VALIDATION_FAILED',
                            fields: zodIssuesToFields(parsedCreateMany.error?.issues, createManyInput),
                            object: req.params?.object,
                        });
                        return;
                    }
                    // [#3939] Cap AFTER the shape check.
                    if (this.enforceBatchSize(res, parsedCreateMany.data.records.length, maxBatch, req.params?.object)) return;
                    const createManyRequest: ServerScopedDataRequest<CreateManyDataRequest> = {
                        object: req.params.object,
                        records: req.body || [],
                        ...(environmentId ? { environmentId } : {}),
                        ...(context ? { context } : {}),
                    };
                    const result = await p.createManyData!(createManyRequest);
                    // [#3431] The strips in the header too. `createManyData`'s
                    // `droppedFields` is already the rows' union (its response
                    // has no per-row slot), so the header names each field once.
                    applyDroppedFieldsHeader(res, result);
                    res.status(201).json(result);
                } catch (error: any) {
                    // [#28782] Rows stored under a failing roll-up: the answer they earned, 201,
                    // with the header the success path sets.
                    const earned = earnedWriteDespiteStaleSummary(error, res, req.params?.object);
                    if (earned) { res.status(201).json(earned); return; }
                    // [#32250] A hook's package-scoped refusal names its
                    // candidates, as the single create does.
                    handleRouteError(res, error, req.params?.object, PACKAGE_SCOPED_CANDIDATES);
                }
            },
            metadata: {
                summary: 'Create multiple records',
                tags: ['data', 'batch'],
            },
        });
    }

    // POST /data/:object/updateMany - Bulk update
    if (operations.updateMany && this.protocol.updateManyData) {
        this.routeManager.register({
            method: 'POST',
            path: `${dataPath}/:object/updateMany`,
            handler: async (req: any, res: any) => {
                try {
                    const environmentId = isScoped ? req.params?.environmentId : undefined;
                    const p = await this.resolveProtocol(environmentId, req);
                    const context = await this.resolveExecCtx(environmentId, req);
                    if (this.enforceAuth(req, res, context)) return;
                    // [#3391] bulk ∧ update — updateMany requires the `bulk` primitive.
                    if (await this.enforceApiAccess(req, res, p, environmentId, 'bulk', context, { bulkChild: 'update' })) return;
                    // [#3933] Validate against the spec contract, and write the
                    // PATH object last. The body used to be spread over
                    // `object: req.params.object`, so `{"object":"other", …}`
                    // moved the write to a different object than the one
                    // `enforceApiAccess` had just cleared — that gate reads
                    // `req.params.object`, so `enable.apiEnabled` / `apiMethods`
                    // (ADR-0049) was enforced on A while B was written. Zod also
                    // strips unknown keys, which keeps a body `context` from
                    // becoming the execution context on a deployment where none
                    // resolves (e.g. an anonymous public-book read, #3963).
                    const { UpdateManyDataRequestSchema } = await import('@objectstack/spec/api');
                    const updateManyInput = { ...(req.body ?? {}), object: req.params.object };
                    const parsedUpdate = UpdateManyDataRequestSchema.safeParse(updateManyInput);
                    if (!parsedUpdate.success) {
                        res.status(400).json({
                            error: 'Invalid updateMany request',
                            code: 'VALIDATION_FAILED',
                            fields: zodIssuesToFields(parsedUpdate.error?.issues, updateManyInput),
                            object: req.params?.object,
                        });
                        return;
                    }
                    // [#3939] Cap AFTER the shape check, so a caller gets the
                    // more specific answer first.
                    if (this.enforceBatchSize(res, parsedUpdate.data.records.length, maxBatch, req.params?.object)) return;
                    if (refuseRowVersionToken(res, parsedUpdate.data.records)) return;
                    const updateManyRequest: ServerScopedDataRequest<UpdateManyDataRequest> = {
                        // [#47239] The parsed body, plus an `atomic` it lost: the protocol refuses that one.
                        ...withMisplacedAtomic(parsedUpdate.data, updateManyInput),
                        ...(environmentId ? { environmentId } : {}),
                        ...(context ? { context } : {}),
                    };
                    const result = await p.updateManyData!(updateManyRequest);
                    // [#3431] Each row's strips in the header too, as their union.
                    applyDroppedFieldsHeader(res, result, (result as { results?: unknown[] } | null)?.results);
                    res.status(bulkReportStatus(result)).json(result);
                } catch (error: any) {
                    handleRouteError(res, error, req.params?.object);
                }
            },
            metadata: {
                summary: 'Update multiple records',
                tags: ['data', 'batch'],
            },
        });
    }

    // POST /data/:object/deleteMany - Bulk delete
    if (operations.deleteMany && this.protocol.deleteManyData) {
        this.routeManager.register({
            method: 'POST',
            path: `${dataPath}/:object/deleteMany`,
            handler: async (req: any, res: any) => {
                try {
                    const environmentId = isScoped ? req.params?.environmentId : undefined;
                    const p = await this.resolveProtocol(environmentId, req);
                    const context = await this.resolveExecCtx(environmentId, req);
                    if (this.enforceAuth(req, res, context)) return;
                    // [#3391] bulk ∧ delete — deleteMany requires the `bulk` primitive.
                    if (await this.enforceApiAccess(req, res, p, environmentId, 'bulk', context, { bulkChild: 'delete' })) return;
                    // [#3897] Validate against the spec contract instead of
                    // splatting the raw body into the protocol request. Zod
                    // object schemas STRIP unknown keys, which is what makes
                    // this a security boundary and not just an error message:
                    // `options` is narrowed to `BatchOptions`, so a body key
                    // (`options.where`, `options.multi`) can no longer ride
                    // into the engine's delete options, and a top-level
                    // `context` can no longer forge the caller's principal on
                    // a route reachable without auth. The protocol layer
                    // refuses the same shapes independently (defence in
                    // depth) — this stops them one hop earlier, with a 400
                    // the caller can act on.
                    // [#3933] The PATH object is written LAST for the same
                    // reason: `enforceApiAccess` gates on `req.params.object`,
                    // so a body `object` would move the delete to an object
                    // whose exposure policy was never checked.
                    const { DeleteManyDataRequestSchema } = await import('@objectstack/spec/api');
                    const deleteManyInput = { ...(req.body ?? {}), object: req.params.object };
                    const parsed = DeleteManyDataRequestSchema.safeParse(deleteManyInput);
                    if (!parsed.success) {
                        res.status(400).json({
                            error: 'Invalid deleteMany request',
                            code: 'VALIDATION_FAILED',
                            fields: zodIssuesToFields(parsed.error?.issues, deleteManyInput),
                            object: req.params?.object,
                        });
                        return;
                    }
                    // [#3939] The cap that matters most: since #3897 this
                    // route deletes per id, so the list length IS the engine
                    // round-trip count.
                    if (this.enforceBatchSize(res, parsed.data.ids.length, maxBatch, req.params?.object)) return;
                    const deleteManyRequest: ServerScopedDataRequest<DeleteManyDataRequest> = {
                        // [#47239] As on updateMany: a stripped `atomic` is refused, not lost.
                        ...withMisplacedAtomic(parsed.data, deleteManyInput),
                        ...(environmentId ? { environmentId } : {}),
                        ...(context ? { context } : {}),
                    };
                    const result = await p.deleteManyData!(deleteManyRequest);
                    res.status(bulkReportStatus(result)).json(result);
                } catch (error: any) {
                    handleRouteError(res, error, req.params?.object);
                }
            },
            metadata: {
                summary: 'Delete multiple records',
                tags: ['data', 'batch'],
            },
        });
    }
}
