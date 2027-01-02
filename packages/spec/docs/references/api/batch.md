# Batch schema — API Protocol property reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Batch Operations API

Provides efficient bulk data operations with transaction support.
Implements P0/P1 requirements for ObjectStack kernel.

Features:
- Batch create/update/delete operations
- Atomic transaction support (all-or-none)
- Partial success handling
- Detailed error reporting per record

Industry alignment: Salesforce Bulk API, Microsoft Dynamics Bulk Operations

> **Source:** `packages/spec/src/api/batch.zod.ts`

## TypeScript Usage

```typescript
import { BatchConfigSchema, BatchOperationResultSchema, BatchOperationType, BatchOptionsSchema, BatchRecordSchema, BatchUpdateRequestSchema, BatchUpdateResponseSchema, CrossObjectBatchDroppedFieldsSchema, CrossObjectBatchNoticeSchema, CrossObjectBatchOperationSchema, CrossObjectBatchRequestSchema, CrossObjectBatchResponseSchema, CrossObjectBatchWarningSchema, DeleteManyRequestSchema, MatchFieldsSchema, UpdateManyRecordSchema, UpdateManyRequestSchema } from '@objectstack/spec/api';
import type { BatchConfig, BatchOperationResult, BatchOperationType, BatchOptions, BatchRecord, BatchUpdateRequest, BatchUpdateResponse, CrossObjectBatchDroppedFields, CrossObjectBatchNotice, CrossObjectBatchOperation, CrossObjectBatchRequest, CrossObjectBatchResponse, CrossObjectBatchWarning, DeleteManyRequest, MatchFields, UpdateManyRecord, UpdateManyRequest } from '@objectstack/spec/api';

// Validate data
const result = BatchConfigSchema.parse(data);
```

---

## BatchConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable batch operations |
| **maxRecordsPerBatch** | `integer` | optional (default: `200`) | Maximum records per batch |
| **defaultOptions** | `{ atomic?: boolean; returnRecords?: boolean; continueOnError?: boolean }` | optional | Default batch options |

### Nested Shape: `BatchConfig.defaultOptions`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **atomic** | `boolean` | optional (default: `false`) | Opt-in all-or-nothing. When explicitly true the whole batch runs inside ONE engine transaction: the first failure rolls back every prior write, and the response reports zero successes — each row carries `errors[0].code` ROLLED_BACK (written, then undone), the causal row its own error, and rows never reached NOT_ATTEMPTED. A runtime that cannot roll back REFUSES the request (501 NOT_IMPLEMENTED) rather than silently degrading to best-effort — probe `capabilities.transactionalBatch` on /discovery first. On a database that has only short transactions (remote Turso) that answer holds for `POST /data/{object}/batch` and `POST /batch`; `updateMany` and `deleteMany` still refuse atomic there. Takes precedence over continueOnError. Default false: sequential best-effort. |
| **returnRecords** | `boolean` | optional (default: `false`) | If true, return full record data in response |
| **continueOnError** | `boolean` | optional (default: `false`) | If true (and atomic=false), continue processing remaining records after errors. Default false: the first failure ENDS the run — records before it stay written (nothing is rolled back on this arm), and every record after it is reported `errors[0].code` NOT_ATTEMPTED rather than omitted, so `results` always covers all `total` records and `succeeded + failed === total`. |
| **validateOnly** | `never` | optional | [REMOVED] `options.validateOnly` was removed from BatchOptions in @objectstack/spec 17.0.0. It was never implemented: the batch surfaces persisted regardless, so a "dry-run" would have silently executed. There is no dry-run today — drop the key. If you need to preview a batch without writing, open an issue so it can be designed (no-commit cascade / constraint semantics) and reintroduced as a flag that actually holds. |


---

## BatchOperationResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | optional | Record ID if operation succeeded |
| **success** | `boolean` | ✅ | Whether this record was processed successfully |
| **errors** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }[]` | optional | Array of errors if operation failed. Branch on `errors[0].code` — an atomic batch that rolled back marks rows that were written then undone with code ROLLED_BACK and rows never reached with NOT_ATTEMPTED, while the causal row keeps its own error. A NON-atomic batch that stopped (the `continueOnError: false` default) marks its un-attempted tail with the same NOT_ATTEMPTED code — rows before the failure stay written and keep reporting success, since nothing was rolled back. |
| **data** | `Record<string, any>` | optional | Full record data (if returnRecords=true) |
| **index** | `number` | optional | Index of the record in the request array |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields LEGALLY stripped from THIS row before it was written — static `readonly` / TRUE `readonlyWhen` on update, or the in-engine static `readonly` strip on create. Per-row because a batch can drop different fields on different rows (`readonlyWhen` is record-state-dependent). Present ONLY when ≥1 field was dropped for this row; the row still succeeded (success unchanged). A single response header cannot say which row dropped what, so this body field stays the canonical per-row channel; REST also sends the `X-ObjectStack-Dropped-Fields` response header on the answer, naming the union of the rows' drops (each field and reason once). Optional — omit-when-empty keeps the shape backward-compatible. |

### Nested Shape: `BatchOperationResult.errors[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `BatchOperationResult.droppedFields[number]`

A write-path strip event: caller-supplied fields legally dropped from the payload, or written with the engine's computed value in place of the caller's

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the write targeted (resolved object name) |
| **fields** | `string[]` | ✅ | Caller-supplied field names whose value the engine did not store: removed from the write payload, or (`stored_expression`) written with the computed value in place of the caller's |
| **reason** | `Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>` | ✅ | Why the fields were dropped: static readonly, a TRUE readonlyWhen predicate, the primary-key strip of a payload id the engine ruled is not an identifier, a computed (formula) field no driver has a column for, or a stored field whose declared expression the engine computes on every write, so the caller's different value was replaced by the computed one |


---

## BatchOperationType

### Allowed Values

* `create`
* `update`
* `upsert`
* `delete`


---

## BatchOptions

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **atomic** | `boolean` | optional (default: `false`) | Opt-in all-or-nothing. When explicitly true the whole batch runs inside ONE engine transaction: the first failure rolls back every prior write, and the response reports zero successes — each row carries `errors[0].code` ROLLED_BACK (written, then undone), the causal row its own error, and rows never reached NOT_ATTEMPTED. A runtime that cannot roll back REFUSES the request (501 NOT_IMPLEMENTED) rather than silently degrading to best-effort — probe `capabilities.transactionalBatch` on /discovery first. On a database that has only short transactions (remote Turso) that answer holds for `POST /data/{object}/batch` and `POST /batch`; `updateMany` and `deleteMany` still refuse atomic there. Takes precedence over continueOnError. Default false: sequential best-effort. |
| **returnRecords** | `boolean` | optional (default: `false`) | If true, return full record data in response |
| **continueOnError** | `boolean` | optional (default: `false`) | If true (and atomic=false), continue processing remaining records after errors. Default false: the first failure ENDS the run — records before it stay written (nothing is rolled back on this arm), and every record after it is reported `errors[0].code` NOT_ATTEMPTED rather than omitted, so `results` always covers all `total` records and `succeeded + failed === total`. |
| **validateOnly** | `never` | optional | [REMOVED] `options.validateOnly` was removed from BatchOptions in @objectstack/spec 17.0.0. It was never implemented: the batch surfaces persisted regardless, so a "dry-run" would have silently executed. There is no dry-run today — drop the key. If you need to preview a batch without writing, open an issue so it can be designed (no-commit cascade / constraint semantics) and reintroduced as a flag that actually holds. |


---

## BatchRecord

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | optional | Record ID (required for update/delete) |
| **data** | `Record<string, any>` | optional | Record data (required for create/update/upsert) |
| **externalId** | `never` | optional | [REMOVED] `records[].externalId` was removed from the batch request in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — it was never read: an upsert row carrying it was matched by `id` alone, so a second send of the same key was refused as a duplicate instead of updating the record. Delete the key, and name the fields that identify the record once, on the request: `matchFields: ['erp_ref']` beside `operation: 'upsert'`, with each row carrying that field's value in its `data`. |
| **expectedVersion** | `string` | optional | The optimistic concurrency token of this row's record (typically the `updated_at` value the client read), the same token `expectedVersion` / `If-Match` carries on the single-record door, compared the same way and in the write itself. It is judged when the row is reached, so it also conflicts with a write an earlier row of the same request made to that record. A token that does not match fails the row with `errors[0].code` CONCURRENT_UPDATE (`httpStatus` 409, the version it met in `details.currentVersion` where it is known) and the record is not written; the other rows follow `options.atomic` and `options.continueOnError` as for any failed row. An empty or blank token, or a value that is not a string (a JSON null included), is refused 400 before any row runs. On an upsert it is compared when the row matches a record; a row that matches none is created, with nothing to compare. A create ignores the token, an empty one included, but a value that is not a string is refused there too. Optional: omit to write without the check. |


---

## BatchUpdateRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **operation** | `Enum<'create' \| 'update' \| 'upsert' \| 'delete'>` | ✅ | Type of batch operation |
| **records** | `{ id?: string; data?: Record<string, any>; expectedVersion?: string }[]` | ✅ | Array of records to process (server caps the count — see batch.maxBatchSize) |
| **options** | `{ atomic?: boolean; returnRecords?: boolean; continueOnError?: boolean }` | optional | Batch operation options |
| **matchFields** | `string[] \| string[][]` | optional | Upsert only: the fields that identify an existing record, so a row is matched by its own values instead of by `id` (an ERP reference, an email, a code). The import's shape: one key set (`['erp_ref']`), or an ordered list of key sets (`[['erp_ref'], ['email']]`), where each row is matched by the first set whose fields are all non-blank in its `data`, and only by that set. The read check comes before match planning: a caller with no read access to the object gets one `403 PERMISSION_DENIED` for the request, before any row and before the key is checked against the object, and nothing is written. The lookup runs as the caller: a record the caller cannot read is not a match, so that row is created (on a unique key it then gets the duplicate refusal a plain create gets); a key field the caller cannot read is refused with `400 INVALID_REQUEST` before any row, and one it reads only masked fails the row. One match updates it, no match creates the row, two or more fail the row with `AMBIGUOUS_MATCH`. A row whose value for a key field is an object or an array fails with `NON_SCALAR_MATCH_KEY`: it is never matched and never created. So does a row matched by a number field whose value the field cannot hold exactly (an integer past 2^53, or a decimal with more digits than a double carries), with `INEXACT_MATCH_KEY`: rounded, it would match another record. So does a row matched by any other field sent a JSON number past 2^53. A decimal sent as a JSON number has lost those digits before it arrives, so it is matched as the number it reads as: send long numbers as strings. Rows of one request that carry the same key fail with `DUPLICATE_MATCH_KEY` and none of them is written: under `continueOnError` each such row fails, otherwise the first one fails, naming the others, and the run stops there. A row blank on every key set fails with `BLANK_MATCH_KEY`, with one key set too (the import creates such a row). Each key set must be declared unique on the object (a unique field, or exactly the fields of a unique index), or the request is refused with `400 INVALID_REQUEST` before any row; the import does not require this. Only within the caller's organization. A key naming a field that holds a list or a structured value is refused with `400 INVALID_REQUEST` before any row. Refused with any other `operation`, on a row that also carries `id`, and when it is written inside `options` or on a row. Absent: upsert matches by `id`, as before. |

### Nested Shape: `BatchUpdateRequest.records[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | optional | Record ID (required for update/delete) |
| **data** | `Record<string, any>` | optional | Record data (required for create/update/upsert) |
| **externalId** | `never` | optional | [REMOVED] `records[].externalId` was removed from the batch request in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — it was never read: an upsert row carrying it was matched by `id` alone, so a second send of the same key was refused as a duplicate instead of updating the record. Delete the key, and name the fields that identify the record once, on the request: `matchFields: ['erp_ref']` beside `operation: 'upsert'`, with each row carrying that field's value in its `data`. |
| **expectedVersion** | `string` | optional | The optimistic concurrency token of this row's record (typically the `updated_at` value the client read), the same token `expectedVersion` / `If-Match` carries on the single-record door, compared the same way and in the write itself. It is judged when the row is reached, so it also conflicts with a write an earlier row of the same request made to that record. A token that does not match fails the row with `errors[0].code` CONCURRENT_UPDATE (`httpStatus` 409, the version it met in `details.currentVersion` where it is known) and the record is not written; the other rows follow `options.atomic` and `options.continueOnError` as for any failed row. An empty or blank token, or a value that is not a string (a JSON null included), is refused 400 before any row runs. On an upsert it is compared when the row matches a record; a row that matches none is created, with nothing to compare. A create ignores the token, an empty one included, but a value that is not a string is refused there too. Optional: omit to write without the check. |
| **matchFields** | `never` | optional | Not accepted on a row: `matchFields` is read beside `operation` and `records` only. Any value here is refused with `400 INVALID_REQUEST` before any row, whatever the operation, and nothing is written. An upsert without a `matchFields` beside `operation` and `records` moves it there; any other operation, or an upsert that already has it there, deletes it here. |

### Nested Shape: `BatchUpdateRequest.options`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **atomic** | `boolean` | optional (default: `false`) | Opt-in all-or-nothing. When explicitly true the whole batch runs inside ONE engine transaction: the first failure rolls back every prior write, and the response reports zero successes — each row carries `errors[0].code` ROLLED_BACK (written, then undone), the causal row its own error, and rows never reached NOT_ATTEMPTED. A runtime that cannot roll back REFUSES the request (501 NOT_IMPLEMENTED) rather than silently degrading to best-effort — probe `capabilities.transactionalBatch` on /discovery first. On a database that has only short transactions (remote Turso) that answer holds for `POST /data/{object}/batch` and `POST /batch`; `updateMany` and `deleteMany` still refuse atomic there. Takes precedence over continueOnError. Default false: sequential best-effort. |
| **returnRecords** | `boolean` | optional (default: `false`) | If true, return full record data in response |
| **continueOnError** | `boolean` | optional (default: `false`) | If true (and atomic=false), continue processing remaining records after errors. Default false: the first failure ENDS the run — records before it stay written (nothing is rolled back on this arm), and every record after it is reported `errors[0].code` NOT_ATTEMPTED rather than omitted, so `results` always covers all `total` records and `succeeded + failed === total`. |
| **validateOnly** | `never` | optional | [REMOVED] `options.validateOnly` was removed from BatchOptions in @objectstack/spec 17.0.0. It was never implemented: the batch surfaces persisted regardless, so a "dry-run" would have silently executed. There is no dry-run today — drop the key. If you need to preview a batch without writing, open an issue so it can be designed (no-commit cascade / constraint semantics) and reintroduced as a flag that actually holds. |
| **matchFields** | `never` | optional | Not accepted inside `options`: `matchFields` is read beside `operation` and `records` only. Any value here is refused with `400 INVALID_REQUEST` before any row, whatever the operation, and nothing is written. An upsert without a `matchFields` beside `operation` and `records` moves it there; any other operation, or an upsert that already has it there, deletes it here. |


---

## BatchUpdateResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **operation** | `Enum<'create' \| 'update' \| 'upsert' \| 'delete'>` | optional | Operation type that was performed |
| **total** | `number` | ✅ | Total number of records in the batch |
| **succeeded** | `number` | ✅ | Number of records that succeeded |
| **failed** | `number` | ✅ | Number of records that failed |
| **results** | `{ id?: string; success: boolean; errors?: object[]; data?: Record<string, any>; … }[]` | ✅ | Detailed results for each record |

### Nested Shape: `BatchUpdateResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `BatchUpdateResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `BatchUpdateResponse.results[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | optional | Record ID if operation succeeded |
| **success** | `boolean` | ✅ | Whether this record was processed successfully |
| **errors** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }[]` | optional | Array of errors if operation failed. Branch on `errors[0].code` — an atomic batch that rolled back marks rows that were written then undone with code ROLLED_BACK and rows never reached with NOT_ATTEMPTED, while the causal row keeps its own error. A NON-atomic batch that stopped (the `continueOnError: false` default) marks its un-attempted tail with the same NOT_ATTEMPTED code — rows before the failure stay written and keep reporting success, since nothing was rolled back. |
| **data** | `Record<string, any>` | optional | Full record data (if returnRecords=true) |
| **index** | `number` | optional | Index of the record in the request array |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields LEGALLY stripped from THIS row before it was written — static `readonly` / TRUE `readonlyWhen` on update, or the in-engine static `readonly` strip on create. Per-row because a batch can drop different fields on different rows (`readonlyWhen` is record-state-dependent). Present ONLY when ≥1 field was dropped for this row; the row still succeeded (success unchanged). A single response header cannot say which row dropped what, so this body field stays the canonical per-row channel; REST also sends the `X-ObjectStack-Dropped-Fields` response header on the answer, naming the union of the rows' drops (each field and reason once). Optional — omit-when-empty keeps the shape backward-compatible. |


---

## CrossObjectBatchDroppedFields

A cross-object batch strip event: dropped fields plus the operation index

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the write targeted (resolved object name) |
| **fields** | `string[]` | ✅ | Caller-supplied field names whose value the engine did not store: removed from the write payload, or (`stored_expression`) written with the computed value in place of the caller's |
| **reason** | `Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>` | ✅ | Why the fields were dropped: static readonly, a TRUE readonlyWhen predicate, the primary-key strip of a payload id the engine ruled is not an identifier, a computed (formula) field no driver has a column for, or a stored field whose declared expression the engine computes on every write, so the caller's different value was replaced by the computed one |
| **index** | `integer` | ✅ | Index of the operation in the request `operations` array |


---

## CrossObjectBatchNotice

The save notice of one cross-object batch operation, plus the operation index

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **index** | `integer` | ✅ | Index of the operation in the request `operations` array |
| **notice** | `string` | ✅ | The author-written message telling the person who made the write what the save set in motion, as the single-record create and update answer it |


---

## CrossObjectBatchOperation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Target object (table) name |
| **action** | `Enum<'create' \| 'update' \| 'delete'>` | optional (default: `"create"`) | Operation to perform (default: create) |
| **id** | `string` | optional | Target record id — required for update and delete |
| **data** | `Record<string, any>` | optional | Record payload for create/update; a value may be `{ $ref: <opIndex> }` to reference an earlier op's created id |
| **expectedVersion** | `string` | optional | Update and delete only: the optimistic concurrency token of the record this operation addresses (typically the `updated_at` value the client read), the same token `expectedVersion` / `If-Match` carries on the single-record door, compared the same way. Every token of the batch is judged before the first operation runs, against the record as it stood when the batch began, so a write of this batch that moves a later operation's record is never a conflict. Each of those records that the caller can read is locked from that check until the batch commits, so of concurrent batches holding the same version one commits and the others are refused; on a driver that declares neither `supports.lockRows` nor `supports.lockRowsInShortTransaction` the check is only a read before the write, and both may commit. A token that does not match answers 409 CONCURRENT_UPDATE with `currentVersion` and `currentRecord` (the record as the caller reads it) and `failedOperation` naming this operation, and nothing in the batch is written. An empty or blank token is refused 400 VALIDATION_FAILED, not treated as omitted, and so is a token on an operation that addresses a record the same batch creates. A JSON null is refused 400 as well (the single-record door reads a body null as no token): omit the key instead. Refused on a create. Optional: omit to write without the check. |


---

## CrossObjectBatchRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **operations** | `{ object: string; action?: Enum<'create' \| 'update' \| 'delete'>; id?: string; data?: Record<string, any>; … }[]` | ✅ | Ordered operations executed in one transaction |
| **atomic** | `boolean` | optional (default: `true`) | Always true — the cross-object batch is all-or-nothing |

### Nested Shape: `CrossObjectBatchRequest.operations[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Target object (table) name |
| **action** | `Enum<'create' \| 'update' \| 'delete'>` | optional (default: `"create"`) | Operation to perform (default: create) |
| **id** | `string` | optional | Target record id — required for update and delete |
| **data** | `Record<string, any>` | optional | Record payload for create/update; a value may be `{ $ref: <opIndex> }` to reference an earlier op's created id |
| **expectedVersion** | `string` | optional | Update and delete only: the optimistic concurrency token of the record this operation addresses (typically the `updated_at` value the client read), the same token `expectedVersion` / `If-Match` carries on the single-record door, compared the same way. Every token of the batch is judged before the first operation runs, against the record as it stood when the batch began, so a write of this batch that moves a later operation's record is never a conflict. Each of those records that the caller can read is locked from that check until the batch commits, so of concurrent batches holding the same version one commits and the others are refused; on a driver that declares neither `supports.lockRows` nor `supports.lockRowsInShortTransaction` the check is only a read before the write, and both may commit. A token that does not match answers 409 CONCURRENT_UPDATE with `currentVersion` and `currentRecord` (the record as the caller reads it) and `failedOperation` naming this operation, and nothing in the batch is written. An empty or blank token is refused 400 VALIDATION_FAILED, not treated as omitted, and so is a token on an operation that addresses a record the same batch creates. A JSON null is refused 400 as well (the single-record door reads a body null as no token): omit the key instead. Refused on a create. Optional: omit to write without the check. |


---

## CrossObjectBatchResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **results** | `any[]` | ✅ | Per-operation result, index-aligned with the request operations |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>; index: integer }[]` | optional | Write-observability: caller-supplied fields the engine LEGALLY stripped from an operation before it was written — static `readonly` or a TRUE `readonlyWhen` predicate. This endpoint is the console record form's save path (master-detail writes parent + children in one transaction), so without it the ONE surface where a user edits a `readonlyWhen` field reported plain success while the value never landed. Each event carries the `index` of its operation. Present ONLY when ≥1 field was dropped; the batch still committed without them (results/success semantics unchanged). Optional — omit-when-empty keeps the shape backward-compatible. |
| **warnings** | `{ rule: string; severity: Enum<'warning' \| 'info'>; field: string; code: string; … }[]` | optional | The advisory validation-rule hits of this batch, in operation order: each `severity: 'warning'` or `'info'` rule whose verdict on the written record of a create or an update was "violated", a parent's and a child's alike, with the rule's author-written `message`. Advisory rules never block, so the batch committed; these are for the person who made it. Present ONLY when ≥1 advisory rule hit. A refused batch answers its error, never `warnings`, and the answer to a repeated `Idempotency-Key` carries none. |
| **notices** | `{ index: integer; notice: string }[]` | optional | The save notices of this batch, in operation order: at most one per create or update, a parent's and a child's alike, set by a hook on that write (`ctx.notice(message)`) or by a `save_notice` node of a flow it triggered. Info severity: an outcome, never a problem. Present ONLY when ≥1 operation set one. A refused batch answers its error, never a notice, and the answer to a repeated `Idempotency-Key` carries none. Response-only: never stored on a record. |

### Nested Shape: `CrossObjectBatchResponse.droppedFields[number]`

A cross-object batch strip event: dropped fields plus the operation index

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the write targeted (resolved object name) |
| **fields** | `string[]` | ✅ | Caller-supplied field names whose value the engine did not store: removed from the write payload, or (`stored_expression`) written with the computed value in place of the caller's |
| **reason** | `Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>` | ✅ | Why the fields were dropped: static readonly, a TRUE readonlyWhen predicate, the primary-key strip of a payload id the engine ruled is not an identifier, a computed (formula) field no driver has a column for, or a stored field whose declared expression the engine computes on every write, so the caller's different value was replaced by the computed one |
| **index** | `integer` | ✅ | Index of the operation in the request `operations` array |

### Nested Shape: `CrossObjectBatchResponse.warnings[number]`

An advisory validation-rule hit of one cross-object batch operation, plus the operation index

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **rule** | `string` | ✅ | The advisory validation rule's declared `name` |
| **severity** | `Enum<'warning' \| 'info'>` | ✅ | The rule's declared severity. Never `error`: an `error` rule refuses the write instead. |
| **field** | `string` | ✅ | The field the rule is about: its first declared field, or `_record` for an object-level rule |
| **code** | `string` | ✅ | Machine-readable finding code, the one a refused write reports for the same rule (`rule_violation` for a predicate rule) |
| **message** | `string` | ✅ | The rule's author-written message, in the caller's locale |
| **index** | `integer` | ✅ | Index of the operation in the request `operations` array |

### Nested Shape: `CrossObjectBatchResponse.notices[number]`

The save notice of one cross-object batch operation, plus the operation index

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **index** | `integer` | ✅ | Index of the operation in the request `operations` array |
| **notice** | `string` | ✅ | The author-written message telling the person who made the write what the save set in motion, as the single-record create and update answer it |


---

## CrossObjectBatchWarning

An advisory validation-rule hit of one cross-object batch operation, plus the operation index

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **rule** | `string` | ✅ | The advisory validation rule's declared `name` |
| **severity** | `Enum<'warning' \| 'info'>` | ✅ | The rule's declared severity. Never `error`: an `error` rule refuses the write instead. |
| **field** | `string` | ✅ | The field the rule is about: its first declared field, or `_record` for an object-level rule |
| **code** | `string` | ✅ | Machine-readable finding code, the one a refused write reports for the same rule (`rule_violation` for a predicate rule) |
| **message** | `string` | ✅ | The rule's author-written message, in the caller's locale |
| **index** | `integer` | ✅ | Index of the operation in the request `operations` array |


---

## DeleteManyRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **ids** | `string[]` | ✅ | Array of record IDs to delete (server caps the count — see batch.maxBatchSize) |
| **options** | `{ atomic?: boolean; returnRecords?: boolean; continueOnError?: boolean }` | optional | Delete options |

### Nested Shape: `DeleteManyRequest.options`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **atomic** | `boolean` | optional (default: `false`) | Opt-in all-or-nothing. When explicitly true the whole batch runs inside ONE engine transaction: the first failure rolls back every prior write, and the response reports zero successes — each row carries `errors[0].code` ROLLED_BACK (written, then undone), the causal row its own error, and rows never reached NOT_ATTEMPTED. A runtime that cannot roll back REFUSES the request (501 NOT_IMPLEMENTED) rather than silently degrading to best-effort — probe `capabilities.transactionalBatch` on /discovery first. On a database that has only short transactions (remote Turso) that answer holds for `POST /data/{object}/batch` and `POST /batch`; `updateMany` and `deleteMany` still refuse atomic there. Takes precedence over continueOnError. Default false: sequential best-effort. |
| **returnRecords** | `boolean` | optional (default: `false`) | If true, return full record data in response |
| **continueOnError** | `boolean` | optional (default: `false`) | If true (and atomic=false), continue processing remaining records after errors. Default false: the first failure ENDS the run — records before it stay written (nothing is rolled back on this arm), and every record after it is reported `errors[0].code` NOT_ATTEMPTED rather than omitted, so `results` always covers all `total` records and `succeeded + failed === total`. |
| **validateOnly** | `never` | optional | [REMOVED] `options.validateOnly` was removed from BatchOptions in @objectstack/spec 17.0.0. It was never implemented: the batch surfaces persisted regardless, so a "dry-run" would have silently executed. There is no dry-run today — drop the key. If you need to preview a batch without writing, open an issue so it can be designed (no-commit cascade / constraint semantics) and reintroduced as a flag that actually holds. |


---

## MatchFields

### Union Options

This schema accepts one of the following structures:

#### Option 1

Type: `string[]`

---

#### Option 2

Type: `string[][]`

---


---

## UpdateManyRecord

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Record ID |
| **data** | `Record<string, any>` | ✅ | Fields to update |
| **expectedVersion** | `string` | optional | The optimistic concurrency token of this row's record (typically the `updated_at` value the client read), the same token `expectedVersion` / `If-Match` carries on the single-record door, compared the same way and in the write itself. It is judged when the row is reached, so it also conflicts with a write an earlier row of the same request made to that record. A token that does not match fails the row with `errors[0].code` CONCURRENT_UPDATE (`httpStatus` 409, the version it met in `details.currentVersion` where it is known) and the record is not written; the other rows follow `options.atomic` and `options.continueOnError` as for any failed row. An empty or blank token, or a value that is not a string (a JSON null included), is refused 400 before any row runs. Optional: omit to write without the check. |


---

## UpdateManyRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **records** | `{ id: string; data: Record<string, any>; expectedVersion?: string }[]` | ✅ | Array of records to update (server caps the count — see batch.maxBatchSize) |
| **options** | `{ atomic?: boolean; returnRecords?: boolean; continueOnError?: boolean }` | optional | Update options |

### Nested Shape: `UpdateManyRequest.records[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Record ID |
| **data** | `Record<string, any>` | ✅ | Fields to update |
| **expectedVersion** | `string` | optional | The optimistic concurrency token of this row's record (typically the `updated_at` value the client read), the same token `expectedVersion` / `If-Match` carries on the single-record door, compared the same way and in the write itself. It is judged when the row is reached, so it also conflicts with a write an earlier row of the same request made to that record. A token that does not match fails the row with `errors[0].code` CONCURRENT_UPDATE (`httpStatus` 409, the version it met in `details.currentVersion` where it is known) and the record is not written; the other rows follow `options.atomic` and `options.continueOnError` as for any failed row. An empty or blank token, or a value that is not a string (a JSON null included), is refused 400 before any row runs. Optional: omit to write without the check. |

### Nested Shape: `UpdateManyRequest.options`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **atomic** | `boolean` | optional (default: `false`) | Opt-in all-or-nothing. When explicitly true the whole batch runs inside ONE engine transaction: the first failure rolls back every prior write, and the response reports zero successes — each row carries `errors[0].code` ROLLED_BACK (written, then undone), the causal row its own error, and rows never reached NOT_ATTEMPTED. A runtime that cannot roll back REFUSES the request (501 NOT_IMPLEMENTED) rather than silently degrading to best-effort — probe `capabilities.transactionalBatch` on /discovery first. On a database that has only short transactions (remote Turso) that answer holds for `POST /data/{object}/batch` and `POST /batch`; `updateMany` and `deleteMany` still refuse atomic there. Takes precedence over continueOnError. Default false: sequential best-effort. |
| **returnRecords** | `boolean` | optional (default: `false`) | If true, return full record data in response |
| **continueOnError** | `boolean` | optional (default: `false`) | If true (and atomic=false), continue processing remaining records after errors. Default false: the first failure ENDS the run — records before it stay written (nothing is rolled back on this arm), and every record after it is reported `errors[0].code` NOT_ATTEMPTED rather than omitted, so `results` always covers all `total` records and `succeeded + failed === total`. |
| **validateOnly** | `never` | optional | [REMOVED] `options.validateOnly` was removed from BatchOptions in @objectstack/spec 17.0.0. It was never implemented: the batch surfaces persisted regardless, so a "dry-run" would have silently executed. There is no dry-run today — drop the key. If you need to preview a batch without writing, open an issue so it can be designed (no-commit cascade / constraint semantics) and reintroduced as a flag that actually holds. |


---

