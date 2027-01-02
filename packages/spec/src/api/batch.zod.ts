// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ApiErrorSchema, BaseResponseSchema, RecordDataSchema } from './contract.zod';
import { DroppedFieldsEventSchema, ValidationAdvisoryEventSchema } from '../data/data-engine.zod';
import { retiredKey } from '../shared/retired-key';

/**
 * Batch Operations API
 * 
 * Provides efficient bulk data operations with transaction support.
 * Implements P0/P1 requirements for ObjectStack kernel.
 * 
 * Features:
 * - Batch create/update/delete operations
 * - Atomic transaction support (all-or-none)
 * - Partial success handling
 * - Detailed error reporting per record
 * 
 * Industry alignment: Salesforce Bulk API, Microsoft Dynamics Bulk Operations
 */

// ==========================================
// Batch Operation Types
// ==========================================

/**
 * Batch Operation Type Enum
 * Defines the type of batch operation to perform
 */
import { lazySchema } from '../shared/lazy-schema';
export const BatchOperationType = z.enum([
  'create',    // Batch insert
  'update',    // Batch update
  'upsert',    // Batch upsert: update the record a row names, else insert — by `id`, or by the request's `matchFields`
  'delete',    // Batch delete
]);

export type BatchOperationType = z.input<typeof BatchOperationType>;

// ==========================================
// Batch Request Schemas
// ==========================================

// [#43693] The single-record door's optimistic lock, per row: the same key,
// token and comparison as `UpdateDataRequestSchema.expectedVersion`. Without it
// the two per-object doors dropped the key and wrote the row, answering
// success to a caller who had asked for the write to be guarded.
const ROW_VERSION_DESCRIPTION =
  'The optimistic concurrency token of this row\'s record (typically the `updated_at` value the client read), '
  + 'the same token `expectedVersion` / `If-Match` carries on the single-record door, compared the same way and '
  + 'in the write itself. It is judged when the row is reached, so it also conflicts with a write an earlier row '
  + 'of the same request made to that record. A token that does not match fails the row with `errors[0].code` '
  + 'CONCURRENT_UPDATE (`httpStatus` 409, the version it met in `details.currentVersion` where it is known) and '
  + 'the record is not written; the other rows follow `options.atomic` and `options.continueOnError` as for any '
  + 'failed row. An empty or blank token, or a value that is not a string (a JSON null included), is refused 400 before '
  + 'any row runs. ';

/**
 * Batch Record Schema
 * Individual record in a batch operation
 */
export const BatchRecordSchema = lazySchema(() => z.object({
  id: z.string().optional().describe('Record ID (required for update/delete)'),
  data: RecordDataSchema.optional().describe('Record data (required for create/update/upsert)'),
  // [#41614] `externalId` was declared "External ID for upsert matching" and
  // never read: the upsert arm forked on `id` alone, so a row re-sent with the
  // same external key was created once and then refused as a duplicate.
  // Ruling 7777750322 (A) replaced it with the request-level `matchFields`
  // below, the import's own key shape matched by the import's own rule, and
  // tombstoned this key so a caller still sending it is told where the key
  // went instead of having it silently stripped.
  externalId: retiredKey(
    '`records[].externalId` was removed from the batch request in @objectstack/spec 19.1.0 (ADR-0049 '
    + 'enforce-or-remove) — it was never read: an upsert row carrying it was matched by `id` alone, so a '
    + 'second send of the same key was refused as a duplicate instead of updating the record. Delete the '
    + 'key, and name the fields that identify the record once, on the request: `matchFields: '
    + '[\'erp_ref\']` beside `operation: \'upsert\'`, with each row carrying that field\'s value in its '
    + '`data`.',
  ),
  expectedVersion: z.string().optional().describe(
    ROW_VERSION_DESCRIPTION
    + 'On an upsert it is compared when the row matches a record; a row that matches none is created, with '
    + 'nothing to compare. A create ignores the token, an empty one included, but a value that is not a string is refused there too. Optional: omit to write without the check.'),
}));

export type BatchRecord = z.input<typeof BatchRecordSchema>;

/**
 * Batch Operation Options Schema
 * Configuration options for batch operations
 */
export const BatchOptionsSchema = lazySchema(() => z.object({
  // ADR-0119 D4. `atomic` declared `.default(true)` while NO enforcement site
  // delivered atomicity: `batchData` merely broke its loop, leaving every prior
  // write committed, and the REST route deliberately forwards the ORIGINAL body
  // rather than the parsed output, so this default never reached the loop at
  // all. Now that the flag is real, the declaration is aligned DOWN to what
  // every site already does rather than up to what none of them did — honouring
  // the old `true` would silently flip the failure semantics of every existing
  // batch caller and hard-fail ordinary batches on any driver that cannot
  // transact. Callers who were explicitly sending `atomic: true` now get what
  // they asked for; callers sending nothing keep today's behaviour exactly.
  atomic: z.boolean().optional().default(false).describe(
    'Opt-in all-or-nothing. When explicitly true the whole batch runs inside ONE engine transaction: '
    + 'the first failure rolls back every prior write, and the response reports zero successes — each row '
    + 'carries `errors[0].code` ROLLED_BACK (written, then undone), the causal row its own error, and rows '
    + 'never reached NOT_ATTEMPTED. A runtime that cannot roll back REFUSES the request '
    + '(501 NOT_IMPLEMENTED) rather than silently degrading to best-effort — probe '
    + '`capabilities.transactionalBatch` on /discovery first. On a database that has only short transactions '
    + '(remote Turso) that answer holds for `POST /data/{object}/batch` and `POST /batch`; `updateMany` and '
    + '`deleteMany` still refuse atomic there. Takes precedence over continueOnError. '
    + 'Default false: sequential best-effort.'),
  returnRecords: z.boolean().optional().default(false).describe('If true, return full record data in response'),
  continueOnError: z.boolean().optional().default(false).describe(
    'If true (and atomic=false), continue processing remaining records after errors. '
    + 'Default false: the first failure ENDS the run — records before it stay written (nothing is rolled '
    + 'back on this arm), and every record after it is reported `errors[0].code` NOT_ATTEMPTED rather than '
    + 'omitted, so `results` always covers all `total` records and `succeeded + failed === total`.'),
  // `validateOnly` promised a dry-run — "validate records without persisting" —
  // but no batch surface ever read it (`updateManyData` / `deleteManyData` /
  // `batchData` all persist regardless). A caller sending `validateOnly: true`
  // to preview a mutation got it EXECUTED: a declared flag actively lying about
  // a data-safety guarantee, the worst shape of "declared ≠ enforced" (PD #10).
  // Retired rather than half-implemented: a real dry-run has its own design
  // space (cascade / constraint semantics under no-commit, response contract)
  // and should be reintroduced deliberately, not back-filled to match a promise
  // nothing kept. Tombstoned so writing it is audible, not silently stripped.
  validateOnly: retiredKey(
    '`options.validateOnly` was removed from BatchOptions in @objectstack/spec 17.0.0. '
    + 'It was never implemented: the batch surfaces persisted regardless, so a "dry-run" would have '
    + 'silently executed. There is no dry-run today — drop the key. If you need to preview a batch '
    + 'without writing, open an issue so it can be designed (no-commit cascade / constraint semantics) '
    + 'and reintroduced as a flag that actually holds.',
  ),
}));

export type BatchOptions = z.input<typeof BatchOptionsSchema>;
/** Post-parse shape of {@link BatchOptions} — defaults applied, transforms run (ADR-0122). */
export type BatchOptionsParsed = z.infer<typeof BatchOptionsSchema>;

/**
 * The fields that identify an existing record for a write that names its
 * record by field VALUES: one key set (`['email']`), or an ordered list of key
 * sets (`[['credit_code'], ['country', 'registration_no']]`), each row matched
 * by the first set whose fields are all non-blank on it.
 *
 * One shape for every door that takes the key — the import
 * (`ImportRequestSchema` `matchFields`) and the batch upsert
 * ({@link BatchUpdateRequestSchema} `matchFields`, #41614) — matched by one rule,
 * `@objectstack/core`'s `match-key.ts`. Each door describes the key it takes.
 */
export const MatchFieldsSchema = lazySchema(() => z.union([
  z.array(z.string()),
  z.array(z.array(z.string()).min(1)).min(1),
]));

export type MatchFields = z.input<typeof MatchFieldsSchema>;

/**
 * [#47192] The refusal of a `matchFields` written inside `options` or on a row
 * of `records`, where no door reads it: the place, as an issue path, and the
 * sentence with the one repair that gets the request past this refusal. An
 * upsert without a `matchFields` of its own moves the key to the request; any
 * other request deletes the stray one. `undefined` when neither place carries
 * the key. The first place found is the one named, `options` before the rows.
 *
 * One rule for both that refuse it, so they cannot give two answers:
 * {@link BatchUpdateRequestSchema}'s refinement and, for a caller in process,
 * the protocol's `batchData`. Both answer `400 INVALID_REQUEST`.
 *
 * It reads the request as sent and assumes nothing of what its keys hold: a
 * caller in process has had no schema before it.
 */
export function misplacedMatchFieldsRefusal(
  request: { operation?: unknown; matchFields?: unknown; records?: unknown; options?: unknown },
): { path: Array<string | number>; message: string } | undefined {
  const carries = (holder: unknown): boolean =>
    typeof holder === 'object' && holder !== null && (holder as { matchFields?: unknown }).matchFields !== undefined;
  const row = Array.isArray(request.records) ? request.records.findIndex(carries) : -1;
  const inOptions = carries(request.options);
  if (!inOptions && row < 0) return undefined;
  const place = inOptions ? 'options.matchFields' : `records[${row}].matchFields`;
  const remedy = request.operation !== 'upsert'
    ? `delete it, as matchFields applies to operation 'upsert' only, not '${String(request.operation)}'.`
    : request.matchFields !== undefined
      ? 'delete it, as this request already has a matchFields beside `operation` and `records`.'
      : 'move it to the request itself, beside `operation` and `records`, as in '
        + '{ "operation": "upsert", "matchFields": ["erp_ref"], "records": [...] }.';
  return {
    path: inOptions ? ['options', 'matchFields'] : ['records', row, 'matchFields'],
    message: `${place} is not read there, so nothing was written: ${remedy}`,
  };
}

/**
 * [#47192] `matchFields` in a place that does not read it, declared so that it
 * is not stripped before {@link misplacedMatchFieldsRefusal} can judge it. No
 * value is accepted: the type is `never` and so is the published JSON Schema
 * (`not: {}`). The parse lets the value through to the request's refinement,
 * because the repair depends on the rest of the request, which a field does
 * not see; a `z.never()` here would answer first, with one text for every case.
 */
const misplacedMatchFields = (place: string) => (z.unknown().optional() as unknown as z.ZodOptional<z.ZodNever>)
  .meta({
    not: {},
    description: `Not accepted ${place}: \`matchFields\` is read beside \`operation\` and \`records\` only. Any value here `
      + 'is refused with `400 INVALID_REQUEST` before any row, whatever the operation, and nothing is written. An upsert '
      + 'without a `matchFields` beside `operation` and `records` moves it there; any other operation, or an upsert that '
      + 'already has it there, deletes it here.',
  });

/**
 * Batch Update Request Schema
 * Request payload for batch update operations
 * 
 * @example
 * // POST /api/v1/data/{object}/batch
 * {
 *   "operation": "update",
 *   "records": [
 *     { "id": "1", "data": { "name": "Updated Name 1", "status": "active" } },
 *     { "id": "2", "data": { "name": "Updated Name 2", "status": "active" } }
 *   ],
 *   "options": {
 *     "atomic": true,
 *     "returnRecords": true
 *   }
 * }
 */
export const BatchUpdateRequestSchema = lazySchema(() => z.object({
  operation: BatchOperationType.describe('Type of batch operation'),
  // [#3939] No `.max()` here: the batch-size cap is
  // `RestServerConfig.batch.maxBatchSize` (1..1000, default 501), enforced at
  // the route so one place decides it. A hardcoded bound in the spec was a
  // second source of truth that never matched — it said 200 while the routes
  // enforced nothing at all. `.min(1)` is gone too: an empty batch is a no-op
  // (`total: 0`), not a client error.
  //
  // Reachability: EMBEDDER-ONLY (#15543, #16801). ⛔ The cap is NOT DEPLOYMENT
  // policy — this comment said exactly that until now, and no shipped boot path
  // makes it true. It is written only by a host that constructs the
  // `RestServerConfig` itself, never by `os serve` or the dev plugin, so a
  // CLI-started deployment always gets the default of 200 and no flag, config
  // file or CLI option moves it; only the embedding host reaches the 1..1000
  // span above. See the WHO CAN WRITE THIS CONFIG (#15543) header in
  // `packages/spec/src/api/rest-server.zod.ts`, which names `batch` among the
  // embedder-only sub-objects, and the per-key REACHABILITY row in
  // `packages/spec/liveness/batch_endpoints.json`.
  // [#47192] `matchFields` is declared on a row and in `options` of THIS request
  // alone, to be refused there: `BatchOptionsSchema` is also the options of
  // `updateMany` and `deleteMany`, which have no such key anywhere.
  records: z.array(BatchRecordSchema.extend({ matchFields: misplacedMatchFields('on a row') }))
    .describe('Array of records to process (server caps the count — see batch.maxBatchSize)'),
  options: BatchOptionsSchema.extend({ matchFields: misplacedMatchFields('inside `options`') })
    .optional().describe('Batch operation options'),
  // [#41614, ruling 7777750322] The import's key, the import's shape and the
  // import's matching rule (`@objectstack/core` `match-key.ts`, shared by both
  // doors): an upsert that names its records by field values instead of ids.
  matchFields: MatchFieldsSchema.optional().describe(
    'Upsert only: the fields that identify an existing record, so a row is matched by its own values '
    + 'instead of by `id` (an ERP reference, an email, a code). The import\'s shape: one key set '
    + '(`[\'erp_ref\']`), or an ordered list of key sets (`[[\'erp_ref\'], [\'email\']]`), where each row '
    + 'is matched by the first set whose fields are all non-blank in its `data`, and only by that set. '
    + 'The read check comes before match planning: a caller with no read access to the object gets one '
    + '`403 PERMISSION_DENIED` for the request, before any row and before the key is checked against the '
    + 'object, and nothing is written. The lookup runs as the caller: a record the caller cannot read is not a match, so '
    + 'that row is created (on a unique key it then gets the duplicate refusal a plain create gets); a key '
    + 'field the caller cannot read is refused with `400 INVALID_REQUEST` before any row, and one it reads '
    + 'only masked fails the row. One match updates it, no match creates the row, two or more fail the row with '
    + '`AMBIGUOUS_MATCH`. A row whose value for a key field is an object or an array fails with '
    + '`NON_SCALAR_MATCH_KEY`: it is never matched and never created. So does a row matched by a number '
    + 'field whose value the field cannot hold exactly (an integer past 2^53, or a decimal with more digits '
    + 'than a double carries), with `INEXACT_MATCH_KEY`: rounded, it would match another record. '
    + 'So does a row matched by any other field sent a JSON number past 2^53. A decimal sent as a JSON number '
    + 'has lost those digits before it arrives, so it is matched as the number it reads as: send long numbers '
    + 'as strings. '
    + 'Rows of one request that carry the same key fail with `DUPLICATE_MATCH_KEY` and '
    + 'none of them is written: under `continueOnError` each such row fails, otherwise the first one '
    + 'fails, naming the others, and the run stops there. A row blank on every key set fails with '
    + '`BLANK_MATCH_KEY`, with one key set too (the import creates such a row). Each key set must be '
    + 'declared unique on the object (a unique field, or exactly the fields of a unique index), or the '
    + 'request is refused with `400 INVALID_REQUEST` before any row; the import does not require this. Only within '
    + 'the caller\'s organization. A key naming a field that holds a list or a structured value is refused '
    + 'with `400 INVALID_REQUEST` before any row. Refused with any other `operation`, on a row that '
    + 'also carries `id`, and when it is written inside `options` or on a row. Absent: upsert matches by `id`, as before.',
  ),
}).superRefine((body, ctx) => {
  // [#47192] First and alone, as the protocol judges it: a request with a stray
  // key gets the one answer the protocol gives. `params.code` is the code of
  // that answer, for the door that turns this issue into it.
  const misplaced = misplacedMatchFieldsRefusal(body);
  if (misplaced !== undefined) {
    ctx.addIssue({ code: 'custom', ...misplaced, params: { code: 'INVALID_REQUEST' } });
    return;
  }
  // [#41614] Declared ≠ enforced, the other way round: a key the door would
  // ignore is refused rather than silently dropped. Same checks the protocol
  // makes for an in-process caller (`protocol-batch-upsert-match.ts`).
  if (body.matchFields === undefined) return;
  if (body.operation !== 'upsert') {
    ctx.addIssue({
      code: 'custom',
      path: ['matchFields'],
      message: `matchFields applies to operation 'upsert' only; '${String(body.operation)}' matches records by id`,
    });
    return;
  }
  if ((body.matchFields as Array<string | string[]>).flat().length === 0) {
    ctx.addIssue({ code: 'custom', path: ['matchFields'], message: 'matchFields names no field: name at least one field that identifies a record' });
  }
  body.records.forEach((record, i) => {
    if (record.id !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['records', i, 'id'],
        message: 'A row of a matchFields upsert is matched by its matchFields values: drop its `id`, or send the batch without matchFields to match by id',
      });
    }
  });
}));

export type BatchUpdateRequest = z.input<typeof BatchUpdateRequestSchema>;
/** Post-parse shape of {@link BatchUpdateRequest} — defaults applied, transforms run (ADR-0122). */
export type BatchUpdateRequestParsed = z.infer<typeof BatchUpdateRequestSchema>;

/**
 * Simplified Batch Update Request (for updateMany API)
 * Simplified request for batch updates without operation field
 * 
 * @example
 * // POST /api/v1/data/{object}/updateMany
 * {
 *   "records": [
 *     { "id": "1", "data": { "name": "Updated Name 1" } },
 *     { "id": "2", "data": { "name": "Updated Name 2" } }
 *   ],
 *   "options": { "atomic": true }
 * }
 */
/**
 * One row of an `updateMany` batch.
 *
 * [#3939] Deliberately NOT {@link BatchRecordSchema}, which makes `id` and
 * `data` optional because the generic `/batch` route serves create (no id) and
 * delete (no data) through the same shape. `updateMany` needs both on every
 * row — `updateManyData` reads `record.id` and `record.data` unconditionally —
 * so reusing the loose shape declared a contract that accepted `{}` and an
 * implementation that could not. This is the shape the route actually
 * validates; {@link UpdateManyDataRequestSchema} extends it with the object
 * name from the URL path.
 */
export const UpdateManyRecordSchema = lazySchema(() => z.object({
  id: z.string().describe('Record ID'),
  data: RecordDataSchema.describe('Fields to update'),
  expectedVersion: z.string().optional().describe(
    ROW_VERSION_DESCRIPTION + 'Optional: omit to write without the check.'),
}));

export type UpdateManyRecord = z.input<typeof UpdateManyRecordSchema>;

export const UpdateManyRequestSchema = lazySchema(() => z.object({
  // [#3939] Cap lives at the route (`batch.maxBatchSize`), not here — see
  // BatchUpdateRequestSchema above.
  records: z.array(UpdateManyRecordSchema).describe('Array of records to update (server caps the count — see batch.maxBatchSize)'),
  options: BatchOptionsSchema.optional().describe('Update options'),
}));

export type UpdateManyRequest = z.input<typeof UpdateManyRequestSchema>;
/** Post-parse shape of {@link UpdateManyRequest} — defaults applied, transforms run (ADR-0122). */
export type UpdateManyRequestParsed = z.infer<typeof UpdateManyRequestSchema>;

// ==========================================
// Batch Response Schemas
// ==========================================

/**
 * Batch Operation Result Schema
 * Result for a single record in a batch operation
 */
export const BatchOperationResultSchema = lazySchema(() => z.object({
  id: z.string().optional().describe('Record ID if operation succeeded'),
  success: z.boolean().describe('Whether this record was processed successfully'),
  errors: z.array(ApiErrorSchema).optional().describe(
    'Array of errors if operation failed. Branch on `errors[0].code` — an atomic batch that rolled back '
    + 'marks rows that were written then undone with code ROLLED_BACK and rows never reached with '
    + 'NOT_ATTEMPTED, while the causal row keeps its own error. A NON-atomic batch that stopped '
    + '(the `continueOnError: false` default) marks its un-attempted tail with the same NOT_ATTEMPTED code '
    + '— rows before the failure stay written and keep reporting success, since nothing was rolled back'
    + '.'),
  data: RecordDataSchema.optional().describe('Full record data (if returnRecords=true)'),
  index: z.number().optional().describe('Index of the record in the request array'),
  droppedFields: z.array(DroppedFieldsEventSchema).optional().describe(
    'Write-observability: caller-supplied fields LEGALLY stripped from ' +
    'THIS row before it was written — static `readonly` / TRUE `readonlyWhen`' +
    ' on update, or the in-engine static `readonly` strip on create. Per-row because a batch can drop ' +
    'different fields on different rows (`readonlyWhen` is record-state-dependent). Present ' +
    'ONLY when ≥1 field was dropped for this row; the row still succeeded (success unchanged). ' +
    'A single response header cannot say which row dropped what, so this body field stays the ' +
    'canonical per-row channel; REST also sends the `X-ObjectStack-Dropped-Fields` response header ' +
    'on the answer, naming the union of the rows\' drops (each field and reason once). ' +
    'Optional — omit-when-empty keeps the shape backward-compatible.'
  ),
}));

export type BatchOperationResult = z.input<typeof BatchOperationResultSchema>;
/** Post-parse shape of {@link BatchOperationResult} — defaults applied, transforms run (ADR-0122). */
export type BatchOperationResultParsed = z.infer<typeof BatchOperationResultSchema>;

/**
 * Batch Update Response Schema
 * Response payload for batch operations
 * 
 * @example Success Response
 * {
 *   "success": true,
 *   "operation": "update",
 *   "total": 2,
 *   "succeeded": 2,
 *   "failed": 0,
 *   "results": [
 *     { "id": "1", "success": true, "index": 0 },
 *     { "id": "2", "success": true, "index": 1 }
 *   ],
 *   "meta": {
 *     "timestamp": "2026-01-29T12:00:00Z",
 *     "duration": 150
 *   }
 * }
 * 
 * @example Partial Success Response (atomic=false)
 * {
 *   "success": false,
 *   "operation": "update",
 *   "total": 2,
 *   "succeeded": 1,
 *   "failed": 1,
 *   "results": [
 *     { "id": "1", "success": true, "index": 0 },
 *     { 
 *       "success": false, 
 *       "index": 1,
 *       "errors": [{ "code": "validation_error", "message": "Invalid email format" }]
 *     }
 *   ],
 *   "meta": {
 *     "timestamp": "2026-01-29T12:00:00Z"
 *   }
 * }
 */
export const BatchUpdateResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  operation: BatchOperationType.optional().describe('Operation type that was performed'),
  total: z.number().describe('Total number of records in the batch'),
  succeeded: z.number().describe('Number of records that succeeded'),
  failed: z.number().describe('Number of records that failed'),
  results: z.array(BatchOperationResultSchema).describe('Detailed results for each record'),
}));

export type BatchUpdateResponse = z.input<typeof BatchUpdateResponseSchema>;
/** Post-parse shape of {@link BatchUpdateResponse} — defaults applied, transforms run (ADR-0122). */
export type BatchUpdateResponseParsed = z.infer<typeof BatchUpdateResponseSchema>;

// ==========================================
// Batch Delete Schemas
// ==========================================

/**
 * Batch Delete Request Schema
 * Simplified request for batch delete operations
 * 
 * @example
 * // POST /api/v1/data/{object}/deleteMany
 * {
 *   "ids": ["1", "2", "3"],
 *   "options": { "atomic": true }
 * }
 */
export const DeleteManyRequestSchema = lazySchema(() => z.object({
  // [#3939] Cap lives at the route (`batch.maxBatchSize`), not here — see
  // BatchUpdateRequestSchema above. This matters more since #3897 made the
  // route delete per id by primary key (for cascade + per-row results): an
  // unbounded list is now N engine round-trips, not one statement.
  ids: z.array(z.string()).describe('Array of record IDs to delete (server caps the count — see batch.maxBatchSize)'),
  options: BatchOptionsSchema.optional().describe('Delete options'),
}));

export type DeleteManyRequest = z.input<typeof DeleteManyRequestSchema>;
/** Post-parse shape of {@link DeleteManyRequest} — defaults applied, transforms run (ADR-0122). */
export type DeleteManyRequestParsed = z.infer<typeof DeleteManyRequestSchema>;

// ==========================================
// API Contract Exports
// ==========================================

/**
 * Batch API Contracts
 * Standardized contracts for batch operations
 */
export const BatchApiContracts = {
  batchOperation: {
    input: BatchUpdateRequestSchema,
    output: BatchUpdateResponseSchema,
  },
  updateMany: {
    input: UpdateManyRequestSchema,
    output: BatchUpdateResponseSchema,
  },
  deleteMany: {
    input: DeleteManyRequestSchema,
    output: BatchUpdateResponseSchema,
  },
};

/**
 * Batch Configuration Schema
 * 
 * Configuration for enabling batch operations API.
 */
export const BatchConfigSchema = lazySchema(() => z.object({
  /** Enable batch operations */
  enabled: z.boolean().default(true).describe('Enable batch operations'),
  
  /** Maximum records per batch */
  maxRecordsPerBatch: z.number().int().min(1).max(1000).default(200).describe('Maximum records per batch'),
  
  /** Default options */
  defaultOptions: BatchOptionsSchema.optional().describe('Default batch options'),
}).passthrough()); // Allow additional properties

export type BatchConfig = z.input<typeof BatchConfigSchema>;
/** Post-parse shape of {@link BatchConfig} — defaults applied, transforms run (ADR-0122). */
export type BatchConfigParsed = z.infer<typeof BatchConfigSchema>;

// ==========================================
// Cross-Object Transactional Batch (issue #1604)
// ==========================================

/**
 * A single operation in a cross-object transactional batch. Targets one object
 * with a create/update/delete action. A value inside `data` may carry an
 * intra-batch reference `{ $ref: <earlier op index> }` that the server resolves
 * to that op's created id — so a child row can point at a parent created earlier
 * in the SAME transaction (master-detail). See ADR-0034 / #1604.
 */
export const CrossObjectBatchOperationSchema = lazySchema(() => z.object({
  object: z.string().min(1).describe('Target object (table) name'),
  action: z.enum(['create', 'update', 'delete']).optional().default('create').describe('Operation to perform (default: create)'),
  id: z.string().optional().describe('Target record id — required for update and delete'),
  data: RecordDataSchema.optional().describe('Record payload for create/update; a value may be { $ref: <opIndex> } to reference an earlier op\'s created id'),
  // The single-record door's optimistic lock, per operation: the same key and
  // the same token as `UpdateDataRequestSchema.expectedVersion` /
  // `DeleteDataRequestSchema.expectedVersion` (the `If-Match` header on
  // `PATCH` / `DELETE /data/:object/:id`), compared the same way. The batch
  // locks every record it judges that the caller can read until it commits, so
  // of simultaneous batches holding one version one commits, as one of
  // simultaneous single writes does.
  // Without it this door wrote every update unconditionally, so a stale save
  // of a form with child rows (the console's master-detail form saves here)
  // replaced a newer one and answered 200.
  expectedVersion: z.string().optional().describe(
    'Update and delete only: the optimistic concurrency token of the record this operation addresses '
    + '(typically the `updated_at` value the client read), the same token `expectedVersion` / `If-Match` '
    + 'carries on the single-record door, compared the same way. Every token of the batch is judged '
    + 'before the first operation runs, against the record as it stood when the batch began, so a write of '
    + 'this batch that moves a later operation\'s record is never a conflict. Each of those records '
    + 'that the caller can read is locked from that check until the batch commits, so of concurrent batches '
    + 'holding the same version one commits and the others are refused; on a driver that declares neither `supports.lockRows` '
    + 'nor `supports.lockRowsInShortTransaction` the check is only a read before the write, and both may commit. A token that does not match '
    + 'answers 409 CONCURRENT_UPDATE with `currentVersion` and `currentRecord` (the record as the caller '
    + 'reads it) and `failedOperation` naming this operation, and nothing in the batch is written. An empty '
    + 'or blank token is refused 400 VALIDATION_FAILED, not treated as omitted, and so is a token on an '
    + 'operation that addresses a record the same batch creates. A JSON null is refused 400 as well (the '
    + 'single-record door reads a body null as no token): omit the key instead. Refused on a create. '
    + 'Optional: omit to write without the check.'),
}).superRefine((op, ctx) => {
  // Declared ≠ enforced: a create has no stored version to compare, so a
  // token on one is refused rather than silently ignored.
  if (op.expectedVersion !== undefined && op.action === 'create') {
    ctx.addIssue({
      code: 'custom',
      path: ['expectedVersion'],
      message: 'expectedVersion applies to an update or a delete; a create has no stored version to compare',
    });
  }
}));

export type CrossObjectBatchOperation = z.input<typeof CrossObjectBatchOperationSchema>;
/** Post-parse shape of {@link CrossObjectBatchOperation} — defaults applied, transforms run (ADR-0122). */
export type CrossObjectBatchOperationParsed = z.infer<typeof CrossObjectBatchOperationSchema>;

/**
 * Request payload for the cross-object transactional batch
 * (`POST {basePath}/batch`). Every operation runs in ONE engine transaction —
 * commit all or roll back all. `atomic` is accepted for contract symmetry but
 * MUST be true (the endpoint is all-or-nothing by construction); a non-atomic
 * per-object batch is served by `POST /data/:object/batch` instead. An update
 * or delete may carry `expectedVersion`: a stale one refuses the whole batch
 * with 409 CONCURRENT_UPDATE.
 *
 * @example
 * // POST /api/v1/batch — parent + child in one transaction (master-detail)
 * {
 *   "operations": [
 *     { "object": "project", "action": "create", "data": { "name": "Apollo" } },
 *     { "object": "task", "action": "create", "data": { "title": "Kickoff", "project": { "$ref": 0 } } }
 *   ]
 * }
 */
export const CrossObjectBatchRequestSchema = lazySchema(() => z.object({
  operations: z.array(CrossObjectBatchOperationSchema).max(1000).describe('Ordered operations executed in one transaction'),
  atomic: z.boolean().optional().default(true).describe('Always true — the cross-object batch is all-or-nothing'),
}));

export type CrossObjectBatchRequest = z.input<typeof CrossObjectBatchRequestSchema>;
/** Post-parse shape of {@link CrossObjectBatchRequest} — defaults applied, transforms run (ADR-0122). */
export type CrossObjectBatchRequestParsed = z.infer<typeof CrossObjectBatchRequestSchema>;

/**
 * One strip event on a cross-object batch, tagged with the operation it
 * belongs to (#3794). The per-object bulk paths hang `droppedFields` on their
 * per-row result object; this batch's `results` entries are the raw record
 * echoes (`z.unknown()`), with no envelope to hang anything on — so the events
 * ride a parallel top-level list and carry `index` to point back at the
 * operation that produced them.
 */
export const CrossObjectBatchDroppedFieldsSchema = lazySchema(() => DroppedFieldsEventSchema.extend({
  index: z.number().int().min(0).describe('Index of the operation in the request `operations` array'),
}).describe('A cross-object batch strip event: dropped fields plus the operation index'));

export type CrossObjectBatchDroppedFields = z.input<typeof CrossObjectBatchDroppedFieldsSchema>;

/**
 * The save notice of one operation of a cross-object batch, tagged with the
 * operation it belongs to. It is what the single-record create and update
 * answer as `notice` (`CreateDataResponseSchema.notice`), and it rides a
 * parallel top-level list for the reason
 * {@link CrossObjectBatchDroppedFieldsSchema} gives: a `results` entry is the
 * bare record, which may have a field named `notice` of its own.
 */
export const CrossObjectBatchNoticeSchema = lazySchema(() => z.object({
  index: z.number().int().min(0).describe('Index of the operation in the request `operations` array'),
  notice: z.string().min(1).describe(
    'The author-written message telling the person who made the write what the save set in motion, ' +
    'as the single-record create and update answer it'
  ),
}).describe('The save notice of one cross-object batch operation, plus the operation index'));

export type CrossObjectBatchNotice = z.input<typeof CrossObjectBatchNoticeSchema>;

/**
 * One advisory validation-rule hit of a cross-object batch, tagged with the
 * operation it belongs to: an entry of what the single-record create and update
 * answer as `warnings` (`CreateDataResponseSchema.warnings`), on a parallel
 * top-level list for the reason {@link CrossObjectBatchDroppedFieldsSchema}
 * gives. It extends the engine's own event, which is also what those answers
 * carry, so every member here is a member of `ValidateDataIssueSchema`.
 */
export const CrossObjectBatchWarningSchema = lazySchema(() => ValidationAdvisoryEventSchema.extend({
  index: z.number().int().min(0).describe('Index of the operation in the request `operations` array'),
}).describe('An advisory validation-rule hit of one cross-object batch operation, plus the operation index'));

export type CrossObjectBatchWarning = z.input<typeof CrossObjectBatchWarningSchema>;

/**
 * Response for the cross-object transactional batch — one result per operation,
 * index-aligned with the request `operations` (create/update echo the record,
 * delete echoes the driver's delete result).
 */
export const CrossObjectBatchResponseSchema = lazySchema(() => z.object({
  results: z.array(z.unknown()).describe('Per-operation result, index-aligned with the request operations'),
  droppedFields: z.array(CrossObjectBatchDroppedFieldsSchema).optional().describe(
    'Write-observability: caller-supplied fields the engine LEGALLY ' +
    'stripped from an operation before it was written — static `readonly` or a TRUE ' +
    '`readonlyWhen` predicate. This endpoint is the console record form\'s save path ' +
    '(master-detail writes parent + children in one transaction), so without it the ONE surface ' +
    'where a user edits a `readonlyWhen` field reported plain success while the value never ' +
    'landed. Each event carries the `index` of its operation. Present ONLY when ≥1 field was ' +
    'dropped; the batch still committed without them (results/success semantics unchanged). ' +
    'Optional — omit-when-empty keeps the shape backward-compatible.'
  ),
  warnings: z.array(CrossObjectBatchWarningSchema).optional().describe(
    'The advisory validation-rule hits of this batch, in operation order: each `severity: \'warning\'` or ' +
    '`\'info\'` rule whose verdict on the written record of a create or an update was "violated", a ' +
    'parent\'s and a child\'s alike, with the rule\'s author-written `message`. Advisory rules never ' +
    'block, so the batch committed; these are for the person who made it. Present ONLY when ≥1 advisory ' +
    'rule hit. A refused batch answers its error, never `warnings`, and the answer to a repeated ' +
    '`Idempotency-Key` carries none.'
  ),
  notices: z.array(CrossObjectBatchNoticeSchema).optional().describe(
    'The save notices of this batch, in operation order: at most one per create or update, a ' +
    'parent\'s and a child\'s alike, set by a hook on that write (`ctx.notice(message)`) or by a ' +
    '`save_notice` node of a flow it triggered. Info severity: an outcome, never a problem. Present ' +
    'ONLY when ≥1 operation set one. A refused batch answers its error, never a notice, and the ' +
    'answer to a repeated `Idempotency-Key` carries none. Response-only: never stored on a record.'
  ),
}));

export type CrossObjectBatchResponse = z.input<typeof CrossObjectBatchResponseSchema>;
