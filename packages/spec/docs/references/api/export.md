# Export schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Data Export & Import Protocol

Defines the export file formats, import validation, template-based field
mapping, and the asynchronous import-job contracts.

Industry alignment: Salesforce Data Export, Airtable CSV Export,
Dynamics 365 Data Management.

The export the platform serves is the synchronous streaming door
`GET /api/v1/data/:object/export`, which answers the file itself as CSV,
JSON or XLSX. `POST /api/v1/data/:object/export` is the same door with the
same parameters in a JSON body, for a filter too long for an address; it
answers the file too, never a job. The asynchronous export-job API that used
to be declared here (export jobs, their progress / download / list shapes,
scheduled exports and `ExportApiContracts`) was never served by any route and
was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove); a recurring
export is a `Job` whose handler you write.

> **Source:** `packages/spec/src/api/export.zod.ts`

## TypeScript Usage

```typescript
import { CreateImportJobRequestSchema, CreateImportJobResponseSchema, DeduplicationStrategy, ExportFormat, ExportImportTemplateSchema, FieldMappingEntrySchema, ImportJobProgressSchema, ImportJobResultsSchema, ImportJobStatus, ImportJobSummarySchema, ImportMappingSchema, ImportRequestSchema, ImportResponseSchema, ImportRowResultSchema, ImportValidationConfigSchema, ImportValidationMode, ImportValidationResultSchema, ImportWriteMode, ListImportJobsRequestSchema, ListImportJobsResponseSchema, UndoImportJobResponseSchema } from '@objectstack/spec/api';
import type { CreateImportJobRequest, CreateImportJobResponse, DeduplicationStrategy, ExportFormat, ExportImportTemplate, FieldMappingEntry, ImportJobProgress, ImportJobResults, ImportJobStatus, ImportJobSummary, ImportMapping, ImportRequest, ImportResponse, ImportRowResult, ImportValidationConfig, ImportValidationMode, ImportValidationResult, ImportWriteMode, ListImportJobsRequest, ListImportJobsResponse, UndoImportJobResponse } from '@objectstack/spec/api';

// Validate data
const result = CreateImportJobRequestSchema.parse(data);
```

---

## CreateImportJobRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **format** | `Enum<'csv' \| 'json' \| 'xlsx'>` | optional | Payload shape: csv text, a rows[] array, or a base64 xlsx (inferred when omitted) |
| **csv** | `string` | optional | CSV text (when format = csv) |
| **rows** | `Record<string, any>[]` | optional | Row objects (when format = json) |
| **xlsxBase64** | `string` | optional | Base64-encoded .xlsx workbook bytes (when format = xlsx); parsed server-side |
| **sheet** | `string \| integer` | optional | Worksheet name or 1-based index to read (xlsx; defaults to the first sheet) |
| **mapping** | `Record<string, string> \| { sourceField: string; targetField: string; targetLabel?: string; transform?: Enum<'none' \| 'uppercase' \| 'lowercase' \| 'trim' \| 'date_format' \| 'lookup'>; … }[]` | optional | Source column → target field mapping |
| **mappingName** | `string` | optional | Name of a registered `mapping` metadata artifact to apply; the server resolves it (org-scoped rows first, then env-wide) and projects columns through it. Mutually exclusive with an inline `mapping` — supplying both is refused (400 CONFLICTING_MAPPING). |
| **dryRun** | `boolean` | optional (default: `false`) | Validate + coerce every row without persisting. The verdict is the engine's own write-path validation, with one boundary an author should know: a preview runs NO automations. Hooks never fire in a dry run — a preview that executed user-authored side effects (mail, outbound calls, writes to other objects) would be the retired `validateOnly` defect in a new spelling. So with `runAutomations: true`, on an object with a `beforeInsert` / `beforeUpdate` hook the app declares, a blank the hook may fill is not refused: the row is `ok`, and its `warnings` name the field. A blank only a hook registered in code would fill is still refused. For hook-derived fields the real write is authoritative. |
| **writeMode** | `Enum<'insert' \| 'update' \| 'upsert'>` | optional (default: `"insert"`) | insert / update / upsert semantics |
| **matchFields** | `string[] \| string[][]` | optional | Fields that identify an existing record (required for update/upsert). Either one key set (`['email']`), or an ordered list of key sets (`[['credit_code'], ['country', 'registration_no']]`) for a sheet whose rows are identified in different ways: each row is matched by the first set whose fields are all non-blank on that row, and only by that set. A row blank on every set fails with `BLANK_MATCH_KEY` instead of being created or skipped, so `skipBlankMatchKey` cannot be combined with key sets. With one key set, a row may leave blank the fields of it that a named mapping's `blankKeyFields` lists; they are not read with ordered key sets. A set that matches more than one record fails the row with `AMBIGUOUS_MATCH`, as one key set does. Rows of one import that carry the same key (the key set each row is matched by, with its cell values as coerced, so an option label and its value are one key) all fail with `DUPLICATE_MATCH_KEY`, naming every row that carries it, and none of them is written, on a dry run as on the import: keep one row per key. A key that is unique inside a company is matched in the company of the row, the one a create of the row would get, and the company is part of the key: one number in two companies is two records. Where the key is unique inside a company, a row whose company comes from a record that an earlier row creates is read only in its turn: of two such rows the first is written and the later one fails with `DUPLICATE_MATCH_KEY`. A row whose value for a key field is an object or an array (a JSON row can carry one) fails with `NON_SCALAR_MATCH_KEY`: it is never matched and never created, on a dry run as on the import. So does a row matched by a number field whose value the field cannot hold exactly (an integer past 2^53, or a decimal with more digits than a double carries), with `INEXACT_MATCH_KEY`: rounded, it would match another record, so keep numbers that long in a text field. So does a row matched by any other field sent a JSON number past 2^53. A decimal sent as a JSON number, or a number cell of an xlsx file matched by a text field, has lost those digits before it is read, so it is matched as the number it reads as: send long numbers as strings, or in text cells. In `update` / `upsert`, a key (this field, or the named mapping's `upsertKey` it falls back to) naming a field that holds a list or a structured value — a `multiple: true` select, radio, lookup, user, file or image field, a `multiselect`, `checkboxes` or `tags` field, or a `json`, `composite`, `repeater`, `record`, `location`, `address` or `vector` field, the population `isMultiValueField` and `STRUCTURED_JSON_TYPES` define — is refused with `400 INVALID_REQUEST` before any row is matched or written, on a dry run as on the import, naming each such field (match on single-value fields: a code, a name, an email); a key naming no such field but a declared part of an address field (`mailing_address.street`) is refused the same way, naming the first such part; a caller that hands rows to the import runner without this door (a mapping's connector pull) gets every row failed with `VALIDATION_ERROR` instead, its `error` the `import_multi_value_match_key` catalog sentence naming the fields by label, in the caller's locale when the caller carries one and English otherwise (a pull carries none); a deployment override reaches it only where the caller passes a translator, which the pulls do not. |
| **runAutomations** | `boolean` | optional (default: `true`) | Fire triggers/hooks for each imported row. ON by default, and opting out must be explicit: automations always ran on import historically (the engine ignored this flag until this flag was honoured), so omitting the key runs them. This matches platform convention (Salesforce fires triggers on import by default). Only the system principal (an in-process caller such as a seed or migration job) may send `runAutomations: false`, because it takes the object's triggers and metadata-bound hooks, its approvals and record freezes among them, off every row: the import doors refuse it from every other caller, every signed-in user and administrator included, with `403 PERMISSION_DENIED` before any row is read. One boundary: a `dryRun` preview runs NO automations whatever this flag says. |
| **treatAsHistorical** | `boolean` | optional (default: `false`) | Import as established historical facts. Two effects, both off by default so a normal import is unchanged: (1) skip the state_machine rule so mid-lifecycle rows (e.g. already-closed tickets, closed_won deals) are not rejected by initialStates; and (2) preserve the original audit timeline — keep the supplied created_at / updated_at / updated_by and author-declared business readonly fields (e.g. closed_at, resolved_by) instead of stamping-now / stripping them. Undoing a historical import mirrors (2): the captured pre-import values are restored verbatim rather than re-stamped. Only the system principal (an in-process caller such as a seed or migration job) may send `treatAsHistorical: true`: the import doors refuse it from every other caller, every signed-in user and administrator included, with `403 PERMISSION_DENIED` before any row is read. |
| **trimWhitespace** | `boolean` | optional (default: `true`) | Trim leading/trailing whitespace from string cells |
| **nullValues** | `string[]` | optional | Strings treated as null/blank (besides empty string) |
| **createMissingOptions** | `boolean` | optional (default: `false`) | Keep a select / radio / multiselect cell that matches none of the field's options instead of failing the row. The cell is stored as written (trimmed; for a multi-value cell, each unmatched item), and the engine's option check admits exactly the values this import kept, on this import's writes (dry run included). The field's option list is not changed: a later write that sends the field is judged against the options again, while one that leaves the field out is not affected. A field bound to a shared picklist that did not resolve is still refused. |
| **skipBlankMatchKey** | `boolean` | optional (default: `false`) | Skip rows whose matchFields are blank (default: upsert creates them, update skips them). A row that holds a value in at least one key field, and is blank only in fields that a named mapping's `blankKeyFields` lists, has a key and is not skipped. One key set only: with ordered key sets a row blank on every set is a row error. |

### Nested Shape: `CreateImportJobRequest.mapping[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceField** | `string` | ✅ | Field name in the source data (import) or object (export) |
| **targetField** | `string` | ✅ | Field name in the target object (import) or file column (export) |
| **targetLabel** | `string` | optional | Display label for the target column (export) |
| **transform** | `Enum<'none' \| 'uppercase' \| 'lowercase' \| 'trim' \| 'date_format' \| 'lookup'>` | optional (default: `"none"`) | Transformation to apply during mapping |
| **defaultValue** | `any` | optional | Default value if source field is null/empty |
| **required** | `boolean` | optional (default: `false`) | Whether this field is required (import validation) |
| **applyOn** | `Enum<'create' \| 'always'>` | optional (default: `"always"`) | When an import writes this column. `always` (default) writes it on every row the import creates or updates. `create` writes it only when the row is created: an `upsert` that matches an existing record leaves that record's value as it is, and an `update` import never writes it, so re-running one upsert refreshes the `always` columns without reverting state written since the first run. A create-only column is still read for matching: the match key a row was found by stays in that row's update. |


---

## CreateImportJobResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **jobId** | `string` | ✅ | Import job id — poll progress/results with this |
| **object** | `string` | ✅ | Target object name |
| **status** | `Enum<'pending' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled'>` | ✅ | Initial job status (usually "pending") |
| **total** | `integer` | ✅ | Rows accepted for processing |
| **createdAt** | `string` | ✅ | Job creation timestamp (ISO 8601) |


---

## DeduplicationStrategy

### Allowed Values

* `skip`
* `update`
* `create_new`
* `fail`


---

## ExportFormat

### Allowed Values

* `csv`
* `json`
* `jsonl`
* `xlsx`
* `parquet`


---

## ExportImportTemplate

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | optional | Template ID (generated on save) |
| **name** | `string` | ✅ | Template machine name (snake_case) |
| **label** | `string` | ✅ | Human-readable template label |
| **description** | `string` | optional | Template description |
| **object** | `string` | ✅ | Target object name |
| **direction** | `Enum<'import' \| 'export' \| 'bidirectional'>` | ✅ | Template direction |
| **format** | `Enum<'csv' \| 'json' \| 'jsonl' \| 'xlsx' \| 'parquet'>` | optional | Default file format for this template |
| **mappings** | `{ sourceField: string; targetField: string; targetLabel?: string; transform?: Enum<'none' \| 'uppercase' \| 'lowercase' \| 'trim' \| 'date_format' \| 'lookup'>; … }[]` | ✅ | Field mapping entries |
| **createdAt** | `string` | optional | Template creation timestamp |
| **updatedAt** | `string` | optional | Last update timestamp |
| **createdBy** | `string` | optional | User who created the template |

### Nested Shape: `ExportImportTemplate.mappings[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceField** | `string` | ✅ | Field name in the source data (import) or object (export) |
| **targetField** | `string` | ✅ | Field name in the target object (import) or file column (export) |
| **targetLabel** | `string` | optional | Display label for the target column (export) |
| **transform** | `Enum<'none' \| 'uppercase' \| 'lowercase' \| 'trim' \| 'date_format' \| 'lookup'>` | optional (default: `"none"`) | Transformation to apply during mapping |
| **defaultValue** | `any` | optional | Default value if source field is null/empty |
| **required** | `boolean` | optional (default: `false`) | Whether this field is required (import validation) |
| **applyOn** | `Enum<'create' \| 'always'>` | optional (default: `"always"`) | When an import writes this column. `always` (default) writes it on every row the import creates or updates. `create` writes it only when the row is created: an `upsert` that matches an existing record leaves that record's value as it is, and an `update` import never writes it, so re-running one upsert refreshes the `always` columns without reverting state written since the first run. A create-only column is still read for matching: the match key a row was found by stays in that row's update. |


---

## FieldMappingEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceField** | `string` | ✅ | Field name in the source data (import) or object (export) |
| **targetField** | `string` | ✅ | Field name in the target object (import) or file column (export) |
| **targetLabel** | `string` | optional | Display label for the target column (export) |
| **transform** | `Enum<'none' \| 'uppercase' \| 'lowercase' \| 'trim' \| 'date_format' \| 'lookup'>` | optional (default: `"none"`) | Transformation to apply during mapping |
| **defaultValue** | `any` | optional | Default value if source field is null/empty |
| **required** | `boolean` | optional (default: `false`) | Whether this field is required (import validation) |
| **applyOn** | `Enum<'create' \| 'always'>` | optional (default: `"always"`) | When an import writes this column. `always` (default) writes it on every row the import creates or updates. `create` writes it only when the row is created: an `upsert` that matches an existing record leaves that record's value as it is, and an `update` import never writes it, so re-running one upsert refreshes the `always` columns without reverting state written since the first run. A create-only column is still read for matching: the match key a row was found by stays in that row's update. |


---

## ImportJobProgress

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **jobId** | `string` | ✅ | Import job id |
| **object** | `string` | ✅ | Target object name |
| **status** | `Enum<'pending' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled'>` | ✅ | Current job status |
| **dryRun** | `boolean` | ✅ | Whether this is a validate-only pass |
| **writeMode** | `Enum<'insert' \| 'update' \| 'upsert'>` | ✅ | Write mode used |
| **total** | `integer` | ✅ | Total rows to process |
| **processed** | `integer` | ✅ | Rows processed so far |
| **created** | `integer` | ✅ | Rows that created a new record |
| **updated** | `integer` | ✅ | Rows that updated an existing record |
| **skipped** | `integer` | ✅ | Rows skipped |
| **errors** | `integer` | ✅ | Rows that failed |
| **documents** | `{ total: integer; created: integer; updated: integer; skipped: integer; … }` | optional | What became of the documents. Only on an import whose mapping declares `children`; on a job, once its import ran to its end, or was cancelled while it ran; one that broke off with an error, or was cancelled before it began, has neither, unless its own server ended it because it could no longer store the progress |
| **lines** | `{ created: integer; deleted: integer }` | optional | What became of their lines. There whenever `documents` is |
| **percentComplete** | `number` | ✅ | processed / total as a percentage |
| **undoable** | `boolean` | ✅ | Whether this job can still be logically rolled back: undo log captured, terminal state, no undo running, and rows left that an undo can revert. A `cancelled` job counts as terminal once `completedAt` is set, because its worker may write until then. |
| **revertedAt** | `string` | optional | When the job was undone / rolled back (ISO 8601): set only once every row is reverted. An undo that a row refused sets nothing, and the job stays undoable for those rows. One that could not vouch for every row (`unrecorded` in its answer) sets nothing either, and with nothing left to revert the job is not undoable any more. |
| **undo** | `{ state: Enum<'running' \| 'interrupted' \| 'finished'>; startedAt: string; total: integer; processed: integer; … }` | optional | The last undo of this job: how far it got, and what it left. Absent on a job nobody has undone |
| **error** | `string` | optional | Why the job failed (when status = failed): the fatal error that aborted it, or, when every row failed, one sentence pointing at the job's `results`, which carry each row's reason, or, when the job was interrupted, how far it got |
| **code** | `string` | optional | Error code beside `error`, for a client that words the reason itself. Set when the job was interrupted: `IMPORT_JOB_INTERRUPTED`, its worker went away in mid-run (for example a server restart). Absent on a job that failed for another reason, or did not fail |
| **startedAt** | `string` | optional | Processing start timestamp (ISO 8601) |
| **completedAt** | `string` | optional | Completion timestamp (ISO 8601) |
| **createdAt** | `string` | ✅ | Job creation timestamp (ISO 8601) |

### Nested Shape: `ImportJobProgress.documents`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | Documents the rows were read as |
| **created** | `integer` | ✅ | Documents created, each with its lines |
| **updated** | `integer` | ✅ | Stored documents changed |
| **skipped** | `integer` | ✅ | Documents skipped whole: in `update` mode, one that is not stored |
| **failed** | `integer` | ✅ | Documents refused whole: neither the document nor any line of it was written |

### Nested Shape: `ImportJobProgress.lines`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **created** | `integer` | ✅ | Lines created |
| **deleted** | `integer` | ✅ | Stored lines removed, because the lines of the file take their place (`absentLines`) |

### Nested Shape: `ImportJobProgress.undo`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `Enum<'running' \| 'interrupted' \| 'finished'>` | ✅ | `running`: the undo goes on in the background. `interrupted`: it was cut off (for example by a server restart) and nothing resumes it; undoing again goes on with the rows that remain. `finished`: it tried every row |
| **startedAt** | `string` | ✅ | When the undo started (ISO 8601) |
| **total** | `integer` | ✅ | Rows the undo set out to revert |
| **processed** | `integer` | ✅ | Rows it has tried so far, reverted or not |
| **deleted** | `integer` | ✅ | Created records deleted. A record that no longer existed counts as reverted, and not here |
| **restored** | `integer` | ✅ | Updated records restored to pre-import values |
| **failed** | `integer` | ✅ | Rows it tried and did not revert |
| **failures** | `{ id: string; action: Enum<'delete' \| 'restore'>; code: string; error: string }[]` | optional | Set once the undo is not running: one entry per row it tried and did not revert, as the undo's own answer lists them |
| **unrecorded** | `{ fromRow: integer; toRow: integer }` | optional | Set once the undo is not running, on a job whose undo cannot vouch for every row, as in the undo's own answer |


---

## ImportJobResults

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **jobId** | `string` | ✅ | Import job id |
| **object** | `string` | ✅ | Target object name |
| **status** | `Enum<'pending' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled'>` | ✅ | Current job status |
| **dryRun** | `boolean` | ✅ | Whether this is a validate-only pass |
| **writeMode** | `Enum<'insert' \| 'update' \| 'upsert'>` | ✅ | Write mode used |
| **total** | `integer` | ✅ | Total rows to process |
| **processed** | `integer` | ✅ | Rows processed so far |
| **created** | `integer` | ✅ | Rows that created a new record |
| **updated** | `integer` | ✅ | Rows that updated an existing record |
| **skipped** | `integer` | ✅ | Rows skipped |
| **errors** | `integer` | ✅ | Rows that failed |
| **documents** | `{ total: integer; created: integer; updated: integer; skipped: integer; … }` | optional | What became of the documents. Only on an import whose mapping declares `children`; on a job, once its import ran to its end, or was cancelled while it ran; one that broke off with an error, or was cancelled before it began, has neither, unless its own server ended it because it could no longer store the progress |
| **lines** | `{ created: integer; deleted: integer }` | optional | What became of their lines. There whenever `documents` is |
| **percentComplete** | `number` | ✅ | processed / total as a percentage |
| **undoable** | `boolean` | ✅ | Whether this job can still be logically rolled back: undo log captured, terminal state, no undo running, and rows left that an undo can revert. A `cancelled` job counts as terminal once `completedAt` is set, because its worker may write until then. |
| **revertedAt** | `string` | optional | When the job was undone / rolled back (ISO 8601): set only once every row is reverted. An undo that a row refused sets nothing, and the job stays undoable for those rows. One that could not vouch for every row (`unrecorded` in its answer) sets nothing either, and with nothing left to revert the job is not undoable any more. |
| **undo** | `{ state: Enum<'running' \| 'interrupted' \| 'finished'>; startedAt: string; total: integer; processed: integer; … }` | optional | The last undo of this job: how far it got, and what it left. Absent on a job nobody has undone |
| **error** | `string` | optional | Why the job failed (when status = failed): the fatal error that aborted it, or, when every row failed, one sentence pointing at the job's `results`, which carry each row's reason, or, when the job was interrupted, how far it got |
| **code** | `string` | optional | Error code beside `error`, for a client that words the reason itself. Set when the job was interrupted: `IMPORT_JOB_INTERRUPTED`, its worker went away in mid-run (for example a server restart). Absent on a job that failed for another reason, or did not fail |
| **startedAt** | `string` | optional | Processing start timestamp (ISO 8601) |
| **completedAt** | `string` | optional | Completion timestamp (ISO 8601) |
| **createdAt** | `string` | ✅ | Job creation timestamp (ISO 8601) |
| **results** | `{ row: integer; ok: boolean; action: Enum<'created' \| 'updated' \| 'skipped' \| 'failed'>; id?: string; … }[]` | ✅ | Capped sample of per-row outcomes, failures first. An ok row, and any `droppedFields` or `warnings` it carries, reaches this reader only if it falls inside the sample; `resultsTruncated` says whether the sample is partial, and the job counters count every row. |
| **resultsTruncated** | `boolean` | ✅ | Whether `results` is a capped sample of a larger set |

### Nested Shape: `ImportJobResults.documents`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | Documents the rows were read as |
| **created** | `integer` | ✅ | Documents created, each with its lines |
| **updated** | `integer` | ✅ | Stored documents changed |
| **skipped** | `integer` | ✅ | Documents skipped whole: in `update` mode, one that is not stored |
| **failed** | `integer` | ✅ | Documents refused whole: neither the document nor any line of it was written |

### Nested Shape: `ImportJobResults.lines`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **created** | `integer` | ✅ | Lines created |
| **deleted** | `integer` | ✅ | Stored lines removed, because the lines of the file take their place (`absentLines`) |

### Nested Shape: `ImportJobResults.undo`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `Enum<'running' \| 'interrupted' \| 'finished'>` | ✅ | `running`: the undo goes on in the background. `interrupted`: it was cut off (for example by a server restart) and nothing resumes it; undoing again goes on with the rows that remain. `finished`: it tried every row |
| **startedAt** | `string` | ✅ | When the undo started (ISO 8601) |
| **total** | `integer` | ✅ | Rows the undo set out to revert |
| **processed** | `integer` | ✅ | Rows it has tried so far, reverted or not |
| **deleted** | `integer` | ✅ | Created records deleted. A record that no longer existed counts as reverted, and not here |
| **restored** | `integer` | ✅ | Updated records restored to pre-import values |
| **failed** | `integer` | ✅ | Rows it tried and did not revert |
| **failures** | `{ id: string; action: Enum<'delete' \| 'restore'>; code: string; error: string }[]` | optional | Set once the undo is not running: one entry per row it tried and did not revert, as the undo's own answer lists them |
| **unrecorded** | `{ fromRow: integer; toRow: integer }` | optional | Set once the undo is not running, on a job whose undo cannot vouch for every row, as in the undo's own answer |

### Nested Shape: `ImportJobResults.results[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **row** | `integer` | ✅ | 1-based row number in the source data |
| **ok** | `boolean` | ✅ | Whether the row succeeded |
| **action** | `Enum<'created' \| 'updated' \| 'skipped' \| 'failed'>` | ✅ | What happened to the row |
| **id** | `string` | optional | Record id (created/updated rows). With a mapping that declares `children`, the id of the document the row belongs to |
| **field** | `string` | optional | Field that caused a coercion/validation error (element 0 of `errors` when present) |
| **code** | `string` | optional | Error code (failed rows; element 0 of `errors` when present). On a `created` or `updated` row, the code of what went wrong after the row was stored. On a `skipped` row, why it was skipped: nothing was stored |
| **error** | `string` | optional | Human-readable error message (failed rows; element 0 of `errors` when present). On an `ok` row, a note: the row is stored, but a hook of the app left an answer the write cannot give, so do not send the row again. In an async job's `results`, an ok row's note reaches the reader only if the row falls inside that capped, failures-first sample |
| **errors** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | Every cell error of a failed row, one element per failed cell, in the validate verdict's issue shape (`field`, `code`, `message`). The list holds the import's cell-coercion errors, and a cell error never carries the advisory-only `rule` or `severity`. A `reference_out_of_scope` cell error also carries `scope`: the row's own columns the lookup was resolved within, each with the cell the row gave it. A `reference_not_found` one carries `perCompany: true` where each company can have its own such number and the company of the row does not settle which one is meant. Present only on a failed row that has at least one cell error, so a row that failed for another reason (a duplicate or ambiguous match key, say) omits it. The first-error keys `field`, `code` and `error` stay and name element 0, so a reader of those keys sees the same answer as before. A server that does not produce this list omits the key, and the row then reports its first error only. |
| **warnings** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | Findings that do not refuse the row, copied verbatim from the validate verdict's row `warnings`: ADR-0104 value shapes under a warn-first posture, each blank field a hook of the app may still fill (`code` `required`, `ERR_UNIT_CODE_REQUIRED` or `ERR_CURRENCY_CODE_REQUIRED`; the import refuses the row if the field stays blank), then the hits of advisory validation rules (`severity: 'warning'` or `'info'`, each naming its `rule` and `severity`). Set only on a dry-run row the verdict accepted: the write would store the row, except that a row with a blank named here is stored only if the app fills that blank with a value the write accepts. A committed row does not carry it: the import does not copy a write answer's `warnings` onto the row. In an async job's `results`, an ok row's warnings reach the reader only if the row falls inside that capped, failures-first sample. The import adds its own `judged_on_import` for what only the import itself can settle: once per unique key, on the first row it is true of, that duplicates were looked for among the records the caller can read, or could not be looked for. With a mapping that declares `children`, the first row of a document that has lines in the file also carries it: what reads the stored document was not checked, so the write may still refuse it. |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields the engine LEGALLY strips from THIS row, one event per reason, in the engine's own `droppedFields` shape and reason vocabulary. A committed row reports the strips its write made. A dry-run row reports the strips its preview runs, which for a row the import would update excludes the primary-key strip, and a `readonlyWhen` lock that reads a stored value the caller cannot read is not judged, so that row can name fewer fields than its commit. The row still succeeds: `ok` and `action` are unchanged. Present only when at least one field was dropped. A server or write path that does not produce this report omits the key too, so an absent key alone does not prove nothing was dropped. In an async job's `results`, an ok row's drops reach the reader only if the row falls inside that capped, failures-first sample. |


---

## ImportJobStatus

### Allowed Values

* `pending`
* `running`
* `succeeded`
* `failed`
* `cancelled`


---

## ImportJobSummary

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **jobId** | `string` | ✅ | Import job id |
| **object** | `string` | ✅ | Target object name |
| **status** | `Enum<'pending' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled'>` | ✅ | Job status |
| **total** | `integer` | ✅ | Total rows |
| **processed** | `integer` | ✅ | Rows processed |
| **created** | `integer` | ✅ | Rows created |
| **updated** | `integer` | ✅ | Rows updated |
| **skipped** | `integer` | ✅ | Rows skipped |
| **errors** | `integer` | ✅ | Rows failed |
| **createdAt** | `string` | ✅ | Job creation timestamp (ISO 8601) |
| **completedAt** | `string` | optional | Completion timestamp (ISO 8601) |
| **undoable** | `boolean` | ✅ | Whether this job can still be logically rolled back |
| **undo** | `{ state: Enum<'running' \| 'interrupted' \| 'finished'>; startedAt: string; total: integer; processed: integer; … }` | optional | The last undo of this job: how far it got. Absent on a job nobody has undone. The job's progress lists the rows it did not revert |
| **revertedAt** | `string` | optional | When the job was undone / rolled back (ISO 8601): set only once every row is reverted. An undo that a row refused sets nothing, and the job stays undoable for those rows. One that could not vouch for every row (`unrecorded` in its answer) sets nothing either, and with nothing left to revert the job is not undoable any more. |

### Nested Shape: `ImportJobSummary.undo`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `Enum<'running' \| 'interrupted' \| 'finished'>` | ✅ | `running`: the undo goes on in the background. `interrupted`: it was cut off (for example by a server restart) and nothing resumes it; undoing again goes on with the rows that remain. `finished`: it tried every row |
| **startedAt** | `string` | ✅ | When the undo started (ISO 8601) |
| **total** | `integer` | ✅ | Rows the undo set out to revert |
| **processed** | `integer` | ✅ | Rows it has tried so far, reverted or not |
| **deleted** | `integer` | ✅ | Created records deleted. A record that no longer existed counts as reverted, and not here |
| **restored** | `integer` | ✅ | Updated records restored to pre-import values |
| **failed** | `integer` | ✅ | Rows it tried and did not revert |


---

## ImportMapping

### Union Options

This schema accepts one of the following structures:

#### Option 1

Type: `Record<string, string>`

---

#### Option 2

Type: `{ sourceField: string; targetField: string; targetLabel?: string; transform?: Enum<'none' | 'uppercase' | 'lowercase' | 'trim' | 'date_format' | 'lookup'>; … }[]`

---


---

## ImportRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **format** | `Enum<'csv' \| 'json' \| 'xlsx'>` | optional | Payload shape: csv text, a rows[] array, or a base64 xlsx (inferred when omitted) |
| **csv** | `string` | optional | CSV text (when format = csv) |
| **rows** | `Record<string, any>[]` | optional | Row objects (when format = json) |
| **xlsxBase64** | `string` | optional | Base64-encoded .xlsx workbook bytes (when format = xlsx); parsed server-side |
| **sheet** | `string \| integer` | optional | Worksheet name or 1-based index to read (xlsx; defaults to the first sheet) |
| **mapping** | `Record<string, string> \| { sourceField: string; targetField: string; targetLabel?: string; transform?: Enum<'none' \| 'uppercase' \| 'lowercase' \| 'trim' \| 'date_format' \| 'lookup'>; … }[]` | optional | Source column → target field mapping |
| **mappingName** | `string` | optional | Name of a registered `mapping` metadata artifact to apply; the server resolves it (org-scoped rows first, then env-wide) and projects columns through it. Mutually exclusive with an inline `mapping` — supplying both is refused (400 CONFLICTING_MAPPING). |
| **dryRun** | `boolean` | optional (default: `false`) | Validate + coerce every row without persisting. The verdict is the engine's own write-path validation, with one boundary an author should know: a preview runs NO automations. Hooks never fire in a dry run — a preview that executed user-authored side effects (mail, outbound calls, writes to other objects) would be the retired `validateOnly` defect in a new spelling. So with `runAutomations: true`, on an object with a `beforeInsert` / `beforeUpdate` hook the app declares, a blank the hook may fill is not refused: the row is `ok`, and its `warnings` name the field. A blank only a hook registered in code would fill is still refused. For hook-derived fields the real write is authoritative. |
| **writeMode** | `Enum<'insert' \| 'update' \| 'upsert'>` | optional (default: `"insert"`) | insert / update / upsert semantics |
| **matchFields** | `string[] \| string[][]` | optional | Fields that identify an existing record (required for update/upsert). Either one key set (`['email']`), or an ordered list of key sets (`[['credit_code'], ['country', 'registration_no']]`) for a sheet whose rows are identified in different ways: each row is matched by the first set whose fields are all non-blank on that row, and only by that set. A row blank on every set fails with `BLANK_MATCH_KEY` instead of being created or skipped, so `skipBlankMatchKey` cannot be combined with key sets. With one key set, a row may leave blank the fields of it that a named mapping's `blankKeyFields` lists; they are not read with ordered key sets. A set that matches more than one record fails the row with `AMBIGUOUS_MATCH`, as one key set does. Rows of one import that carry the same key (the key set each row is matched by, with its cell values as coerced, so an option label and its value are one key) all fail with `DUPLICATE_MATCH_KEY`, naming every row that carries it, and none of them is written, on a dry run as on the import: keep one row per key. A key that is unique inside a company is matched in the company of the row, the one a create of the row would get, and the company is part of the key: one number in two companies is two records. Where the key is unique inside a company, a row whose company comes from a record that an earlier row creates is read only in its turn: of two such rows the first is written and the later one fails with `DUPLICATE_MATCH_KEY`. A row whose value for a key field is an object or an array (a JSON row can carry one) fails with `NON_SCALAR_MATCH_KEY`: it is never matched and never created, on a dry run as on the import. So does a row matched by a number field whose value the field cannot hold exactly (an integer past 2^53, or a decimal with more digits than a double carries), with `INEXACT_MATCH_KEY`: rounded, it would match another record, so keep numbers that long in a text field. So does a row matched by any other field sent a JSON number past 2^53. A decimal sent as a JSON number, or a number cell of an xlsx file matched by a text field, has lost those digits before it is read, so it is matched as the number it reads as: send long numbers as strings, or in text cells. In `update` / `upsert`, a key (this field, or the named mapping's `upsertKey` it falls back to) naming a field that holds a list or a structured value — a `multiple: true` select, radio, lookup, user, file or image field, a `multiselect`, `checkboxes` or `tags` field, or a `json`, `composite`, `repeater`, `record`, `location`, `address` or `vector` field, the population `isMultiValueField` and `STRUCTURED_JSON_TYPES` define — is refused with `400 INVALID_REQUEST` before any row is matched or written, on a dry run as on the import, naming each such field (match on single-value fields: a code, a name, an email); a key naming no such field but a declared part of an address field (`mailing_address.street`) is refused the same way, naming the first such part; a caller that hands rows to the import runner without this door (a mapping's connector pull) gets every row failed with `VALIDATION_ERROR` instead, its `error` the `import_multi_value_match_key` catalog sentence naming the fields by label, in the caller's locale when the caller carries one and English otherwise (a pull carries none); a deployment override reaches it only where the caller passes a translator, which the pulls do not. |
| **runAutomations** | `boolean` | optional (default: `true`) | Fire triggers/hooks for each imported row. ON by default, and opting out must be explicit: automations always ran on import historically (the engine ignored this flag until this flag was honoured), so omitting the key runs them. This matches platform convention (Salesforce fires triggers on import by default). Only the system principal (an in-process caller such as a seed or migration job) may send `runAutomations: false`, because it takes the object's triggers and metadata-bound hooks, its approvals and record freezes among them, off every row: the import doors refuse it from every other caller, every signed-in user and administrator included, with `403 PERMISSION_DENIED` before any row is read. One boundary: a `dryRun` preview runs NO automations whatever this flag says. |
| **treatAsHistorical** | `boolean` | optional (default: `false`) | Import as established historical facts. Two effects, both off by default so a normal import is unchanged: (1) skip the state_machine rule so mid-lifecycle rows (e.g. already-closed tickets, closed_won deals) are not rejected by initialStates; and (2) preserve the original audit timeline — keep the supplied created_at / updated_at / updated_by and author-declared business readonly fields (e.g. closed_at, resolved_by) instead of stamping-now / stripping them. Undoing a historical import mirrors (2): the captured pre-import values are restored verbatim rather than re-stamped. Only the system principal (an in-process caller such as a seed or migration job) may send `treatAsHistorical: true`: the import doors refuse it from every other caller, every signed-in user and administrator included, with `403 PERMISSION_DENIED` before any row is read. |
| **trimWhitespace** | `boolean` | optional (default: `true`) | Trim leading/trailing whitespace from string cells |
| **nullValues** | `string[]` | optional | Strings treated as null/blank (besides empty string) |
| **createMissingOptions** | `boolean` | optional (default: `false`) | Keep a select / radio / multiselect cell that matches none of the field's options instead of failing the row. The cell is stored as written (trimmed; for a multi-value cell, each unmatched item), and the engine's option check admits exactly the values this import kept, on this import's writes (dry run included). The field's option list is not changed: a later write that sends the field is judged against the options again, while one that leaves the field out is not affected. A field bound to a shared picklist that did not resolve is still refused. |
| **skipBlankMatchKey** | `boolean` | optional (default: `false`) | Skip rows whose matchFields are blank (default: upsert creates them, update skips them). A row that holds a value in at least one key field, and is blank only in fields that a named mapping's `blankKeyFields` lists, has a key and is not skipped. One key set only: with ordered key sets a row blank on every set is a row error. |

### Nested Shape: `ImportRequest.mapping[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceField** | `string` | ✅ | Field name in the source data (import) or object (export) |
| **targetField** | `string` | ✅ | Field name in the target object (import) or file column (export) |
| **targetLabel** | `string` | optional | Display label for the target column (export) |
| **transform** | `Enum<'none' \| 'uppercase' \| 'lowercase' \| 'trim' \| 'date_format' \| 'lookup'>` | optional (default: `"none"`) | Transformation to apply during mapping |
| **defaultValue** | `any` | optional | Default value if source field is null/empty |
| **required** | `boolean` | optional (default: `false`) | Whether this field is required (import validation) |
| **applyOn** | `Enum<'create' \| 'always'>` | optional (default: `"always"`) | When an import writes this column. `always` (default) writes it on every row the import creates or updates. `create` writes it only when the row is created: an `upsert` that matches an existing record leaves that record's value as it is, and an `update` import never writes it, so re-running one upsert refreshes the `always` columns without reverting state written since the first run. A create-only column is still read for matching: the match key a row was found by stays in that row's update. |


---

## ImportResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Target object name |
| **dryRun** | `boolean` | ✅ | Whether this was a validate-only pass |
| **writeMode** | `Enum<'insert' \| 'update' \| 'upsert'>` | ✅ | Write mode used |
| **total** | `integer` | ✅ | Rows processed |
| **ok** | `integer` | ✅ | Rows that succeeded |
| **errors** | `integer` | ✅ | Rows that failed |
| **created** | `integer` | ✅ | Rows that created a new record |
| **updated** | `integer` | ✅ | Rows that updated an existing record |
| **skipped** | `integer` | ✅ | Rows skipped (no match in update mode, etc.) |
| **documents** | `{ total: integer; created: integer; updated: integer; skipped: integer; … }` | optional | What became of the documents. Only on an import whose mapping declares `children`; on a job, once its import ran to its end, or was cancelled while it ran; one that broke off with an error, or was cancelled before it began, has neither, unless its own server ended it because it could no longer store the progress |
| **lines** | `{ created: integer; deleted: integer }` | optional | What became of their lines. There whenever `documents` is |
| **results** | `{ row: integer; ok: boolean; action: Enum<'created' \| 'updated' \| 'skipped' \| 'failed'>; id?: string; … }[]` | ✅ | Per-row outcomes |

### Nested Shape: `ImportResponse.documents`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | Documents the rows were read as |
| **created** | `integer` | ✅ | Documents created, each with its lines |
| **updated** | `integer` | ✅ | Stored documents changed |
| **skipped** | `integer` | ✅ | Documents skipped whole: in `update` mode, one that is not stored |
| **failed** | `integer` | ✅ | Documents refused whole: neither the document nor any line of it was written |

### Nested Shape: `ImportResponse.lines`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **created** | `integer` | ✅ | Lines created |
| **deleted** | `integer` | ✅ | Stored lines removed, because the lines of the file take their place (`absentLines`) |

### Nested Shape: `ImportResponse.results[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **row** | `integer` | ✅ | 1-based row number in the source data |
| **ok** | `boolean` | ✅ | Whether the row succeeded |
| **action** | `Enum<'created' \| 'updated' \| 'skipped' \| 'failed'>` | ✅ | What happened to the row |
| **id** | `string` | optional | Record id (created/updated rows). With a mapping that declares `children`, the id of the document the row belongs to |
| **field** | `string` | optional | Field that caused a coercion/validation error (element 0 of `errors` when present) |
| **code** | `string` | optional | Error code (failed rows; element 0 of `errors` when present). On a `created` or `updated` row, the code of what went wrong after the row was stored. On a `skipped` row, why it was skipped: nothing was stored |
| **error** | `string` | optional | Human-readable error message (failed rows; element 0 of `errors` when present). On an `ok` row, a note: the row is stored, but a hook of the app left an answer the write cannot give, so do not send the row again. In an async job's `results`, an ok row's note reaches the reader only if the row falls inside that capped, failures-first sample |
| **errors** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | Every cell error of a failed row, one element per failed cell, in the validate verdict's issue shape (`field`, `code`, `message`). The list holds the import's cell-coercion errors, and a cell error never carries the advisory-only `rule` or `severity`. A `reference_out_of_scope` cell error also carries `scope`: the row's own columns the lookup was resolved within, each with the cell the row gave it. A `reference_not_found` one carries `perCompany: true` where each company can have its own such number and the company of the row does not settle which one is meant. Present only on a failed row that has at least one cell error, so a row that failed for another reason (a duplicate or ambiguous match key, say) omits it. The first-error keys `field`, `code` and `error` stay and name element 0, so a reader of those keys sees the same answer as before. A server that does not produce this list omits the key, and the row then reports its first error only. |
| **warnings** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | Findings that do not refuse the row, copied verbatim from the validate verdict's row `warnings`: ADR-0104 value shapes under a warn-first posture, each blank field a hook of the app may still fill (`code` `required`, `ERR_UNIT_CODE_REQUIRED` or `ERR_CURRENCY_CODE_REQUIRED`; the import refuses the row if the field stays blank), then the hits of advisory validation rules (`severity: 'warning'` or `'info'`, each naming its `rule` and `severity`). Set only on a dry-run row the verdict accepted: the write would store the row, except that a row with a blank named here is stored only if the app fills that blank with a value the write accepts. A committed row does not carry it: the import does not copy a write answer's `warnings` onto the row. In an async job's `results`, an ok row's warnings reach the reader only if the row falls inside that capped, failures-first sample. The import adds its own `judged_on_import` for what only the import itself can settle: once per unique key, on the first row it is true of, that duplicates were looked for among the records the caller can read, or could not be looked for. With a mapping that declares `children`, the first row of a document that has lines in the file also carries it: what reads the stored document was not checked, so the write may still refuse it. |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields the engine LEGALLY strips from THIS row, one event per reason, in the engine's own `droppedFields` shape and reason vocabulary. A committed row reports the strips its write made. A dry-run row reports the strips its preview runs, which for a row the import would update excludes the primary-key strip, and a `readonlyWhen` lock that reads a stored value the caller cannot read is not judged, so that row can name fewer fields than its commit. The row still succeeds: `ok` and `action` are unchanged. Present only when at least one field was dropped. A server or write path that does not produce this report omits the key too, so an absent key alone does not prove nothing was dropped. In an async job's `results`, an ok row's drops reach the reader only if the row falls inside that capped, failures-first sample. |


---

## ImportRowResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **row** | `integer` | ✅ | 1-based row number in the source data |
| **ok** | `boolean` | ✅ | Whether the row succeeded |
| **action** | `Enum<'created' \| 'updated' \| 'skipped' \| 'failed'>` | ✅ | What happened to the row |
| **id** | `string` | optional | Record id (created/updated rows). With a mapping that declares `children`, the id of the document the row belongs to |
| **field** | `string` | optional | Field that caused a coercion/validation error (element 0 of `errors` when present) |
| **code** | `string` | optional | Error code (failed rows; element 0 of `errors` when present). On a `created` or `updated` row, the code of what went wrong after the row was stored. On a `skipped` row, why it was skipped: nothing was stored |
| **error** | `string` | optional | Human-readable error message (failed rows; element 0 of `errors` when present). On an `ok` row, a note: the row is stored, but a hook of the app left an answer the write cannot give, so do not send the row again. In an async job's `results`, an ok row's note reaches the reader only if the row falls inside that capped, failures-first sample |
| **errors** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | Every cell error of a failed row, one element per failed cell, in the validate verdict's issue shape (`field`, `code`, `message`). The list holds the import's cell-coercion errors, and a cell error never carries the advisory-only `rule` or `severity`. A `reference_out_of_scope` cell error also carries `scope`: the row's own columns the lookup was resolved within, each with the cell the row gave it. A `reference_not_found` one carries `perCompany: true` where each company can have its own such number and the company of the row does not settle which one is meant. Present only on a failed row that has at least one cell error, so a row that failed for another reason (a duplicate or ambiguous match key, say) omits it. The first-error keys `field`, `code` and `error` stay and name element 0, so a reader of those keys sees the same answer as before. A server that does not produce this list omits the key, and the row then reports its first error only. |
| **warnings** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | Findings that do not refuse the row, copied verbatim from the validate verdict's row `warnings`: ADR-0104 value shapes under a warn-first posture, each blank field a hook of the app may still fill (`code` `required`, `ERR_UNIT_CODE_REQUIRED` or `ERR_CURRENCY_CODE_REQUIRED`; the import refuses the row if the field stays blank), then the hits of advisory validation rules (`severity: 'warning'` or `'info'`, each naming its `rule` and `severity`). Set only on a dry-run row the verdict accepted: the write would store the row, except that a row with a blank named here is stored only if the app fills that blank with a value the write accepts. A committed row does not carry it: the import does not copy a write answer's `warnings` onto the row. In an async job's `results`, an ok row's warnings reach the reader only if the row falls inside that capped, failures-first sample. The import adds its own `judged_on_import` for what only the import itself can settle: once per unique key, on the first row it is true of, that duplicates were looked for among the records the caller can read, or could not be looked for. With a mapping that declares `children`, the first row of a document that has lines in the file also carries it: what reads the stored document was not checked, so the write may still refuse it. |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields the engine LEGALLY strips from THIS row, one event per reason, in the engine's own `droppedFields` shape and reason vocabulary. A committed row reports the strips its write made. A dry-run row reports the strips its preview runs, which for a row the import would update excludes the primary-key strip, and a `readonlyWhen` lock that reads a stored value the caller cannot read is not judged, so that row can name fewer fields than its commit. The row still succeeds: `ok` and `action` are unchanged. Present only when at least one field was dropped. A server or write path that does not produce this report omits the key too, so an absent key alone does not prove nothing was dropped. In an async job's `results`, an ok row's drops reach the reader only if the row falls inside that capped, failures-first sample. |

### Nested Shape: `ImportRowResult.errors[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | The field the finding is about (`_record` for an object-level rule). |
| **code** | `string` | ✅ | Machine-readable finding code, e.g. `required`, `invalid_type`, `rule_violation`. |
| **message** | `string` | ✅ | Human-readable message — a validation rule's author-written text where one exists. |
| **rule** | `string` | optional | The `name` of the ADVISORY validation rule this finding reports. Present only on an advisory rule hit. |
| **severity** | `Enum<'warning' \| 'info'>` | optional | The advisory rule's declared severity, `warning` or `info`. Present only on an advisory rule hit. |
| **scope** | `{ field: string; value: string }[]` | optional | The row columns a scoped lookup cell was resolved within, each with the cell the row gave it, in the order the refusal names them. Present only on an import cell error whose `code` is `reference_out_of_scope`: the value matches a record, but none within these columns, so a client can name the scoping column and its cell in its own text instead of parsing `message`. |
| **perCompany** | `true` | optional | Tells a number whose company is not settled apart from one that no record has. Present, and always `true`, only on an import cell error whose `code` is `reference_not_found`: each company can have its own such number, the caller can read a record that has it, and the company of the row does not settle which one is meant. Naming the right company in the row, or writing the record id, settles it. Absent where the caller can read no record with the number, whether or not one exists. |

### Nested Shape: `ImportRowResult.warnings[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | The field the finding is about (`_record` for an object-level rule). |
| **code** | `string` | ✅ | Machine-readable finding code, e.g. `required`, `invalid_type`, `rule_violation`. |
| **message** | `string` | ✅ | Human-readable message — a validation rule's author-written text where one exists. |
| **rule** | `string` | optional | The `name` of the ADVISORY validation rule this finding reports. Present only on an advisory rule hit. |
| **severity** | `Enum<'warning' \| 'info'>` | optional | The advisory rule's declared severity, `warning` or `info`. Present only on an advisory rule hit. |
| **scope** | `{ field: string; value: string }[]` | optional | The row columns a scoped lookup cell was resolved within, each with the cell the row gave it, in the order the refusal names them. Present only on an import cell error whose `code` is `reference_out_of_scope`: the value matches a record, but none within these columns, so a client can name the scoping column and its cell in its own text instead of parsing `message`. |
| **perCompany** | `true` | optional | Tells a number whose company is not settled apart from one that no record has. Present, and always `true`, only on an import cell error whose `code` is `reference_not_found`: each company can have its own such number, the caller can read a record that has it, and the company of the row does not settle which one is meant. Naming the right company in the row, or writing the record id, settles it. Absent where the caller can read no record with the number, whether or not one exists. |

### Nested Shape: `ImportRowResult.droppedFields[number]`

A write-path strip event: caller-supplied fields legally dropped from the payload, or written with the engine's computed value in place of the caller's

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the write targeted (resolved object name) |
| **fields** | `string[]` | ✅ | Caller-supplied field names whose value the engine did not store: removed from the write payload, or (`stored_expression`) written with the computed value in place of the caller's |
| **reason** | `Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>` | ✅ | Why the fields were dropped: static readonly, a TRUE readonlyWhen predicate, the primary-key strip of a payload id the engine ruled is not an identifier, a computed (formula) field no driver has a column for, or a stored field whose declared expression the engine computes on every write, so the caller's different value was replaced by the computed one |


---

## ImportValidationConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **mode** | `Enum<'strict' \| 'lenient' \| 'dry_run'>` | optional (default: `"strict"`) | Validation mode for the import |
| **deduplication** | `{ strategy?: Enum<'skip' \| 'update' \| 'create_new' \| 'fail'>; matchFields: string[] }` | optional | Deduplication configuration |
| **maxErrors** | `integer` | optional (default: `100`) | Maximum validation errors before aborting |
| **trimWhitespace** | `boolean` | optional (default: `true`) | Trim leading/trailing whitespace from string fields |
| **dateFormat** | `string` | optional | Expected date format in import data (e.g., "YYYY-MM-DD") |
| **nullValues** | `string[]` | optional | Strings to treat as null (e.g., ["", "N/A", "null"]) |

### Nested Shape: `ImportValidationConfig.deduplication`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `Enum<'skip' \| 'update' \| 'create_new' \| 'fail'>` | optional (default: `"skip"`) | How to handle duplicate records |
| **matchFields** | `string[]` | ✅ | Fields used to identify duplicates (e.g., "email", "external_id") |


---

## ImportValidationMode

### Allowed Values

* `strict`
* `lenient`
* `dry_run`


---

## ImportValidationResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ totalRecords: integer; validRecords: integer; invalidRecords: integer; duplicateRecords: integer; … }` | ✅ |  |

### Nested Shape: `ImportValidationResult.error`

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

### Nested Shape: `ImportValidationResult.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `ImportValidationResult.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **totalRecords** | `integer` | ✅ | Total records in import file |
| **validRecords** | `integer` | ✅ | Records that passed validation |
| **invalidRecords** | `integer` | ✅ | Records that failed validation |
| **duplicateRecords** | `integer` | ✅ | Duplicate records detected |
| **errors** | `{ row: integer; field?: string; code: string; message: string }[]` | ✅ | List of validation errors |
| **preview** | `Record<string, any>[]` | optional | Preview of first N valid records (for dry_run mode) |


---

## ImportWriteMode

### Allowed Values

* `insert`
* `update`
* `upsert`


---

## ListImportJobsRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | optional | Filter to one target object |
| **status** | `Enum<'pending' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled'>` | optional | Filter by job status |
| **limit** | `integer` | optional (default: `50`) | Max rows to return |
| **offset** | `integer` | optional (default: `0`) | Pagination offset |


---

## ListImportJobsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **jobs** | `{ jobId: string; object: string; status: Enum<'pending' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled'>; total: integer; … }[]` | ✅ | Import jobs, newest first |

### Nested Shape: `ListImportJobsResponse.jobs[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **jobId** | `string` | ✅ | Import job id |
| **object** | `string` | ✅ | Target object name |
| **status** | `Enum<'pending' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled'>` | ✅ | Job status |
| **total** | `integer` | ✅ | Total rows |
| **processed** | `integer` | ✅ | Rows processed |
| **created** | `integer` | ✅ | Rows created |
| **updated** | `integer` | ✅ | Rows updated |
| **skipped** | `integer` | ✅ | Rows skipped |
| **errors** | `integer` | ✅ | Rows failed |
| **createdAt** | `string` | ✅ | Job creation timestamp (ISO 8601) |
| **completedAt** | `string` | optional | Completion timestamp (ISO 8601) |
| **undoable** | `boolean` | ✅ | Whether this job can still be logically rolled back |
| **undo** | `{ state: Enum<'running' \| 'interrupted' \| 'finished'>; startedAt: string; total: integer; processed: integer; … }` | optional | The last undo of this job: how far it got. Absent on a job nobody has undone. The job's progress lists the rows it did not revert |
| **revertedAt** | `string` | optional | When the job was undone / rolled back (ISO 8601): set only once every row is reverted. An undo that a row refused sets nothing, and the job stays undoable for those rows. One that could not vouch for every row (`unrecorded` in its answer) sets nothing either, and with nothing left to revert the job is not undoable any more. |


---

## UndoImportJobResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Whether every row was reverted. False when any row is listed in `failures` or `unrecorded` is set: the undo did not complete, or cannot tell, and the job is not stamped reverted. False as well while the undo runs (`running`). |
| **running** | `true` | optional | Set when the undo is still running: the counts and `failures` are the ones so far. Poll the job's progress for the outcome, in its `undo` and `revertedAt`. Absent on an undo that has ended |
| **jobId** | `string` | ✅ | Import job id |
| **object** | `string` | ✅ | Target object name |
| **deleted** | `integer` | ✅ | Created records deleted |
| **restored** | `integer` | ✅ | Updated records restored to pre-import values |
| **failed** | `integer` | ✅ | Rows the undo did not revert: one per entry in `failures` |
| **failures** | `{ id: string; action: Enum<'delete' \| 'restore'>; code: string; error: string }[]` | ✅ | One entry per row the undo did not revert, in the order the undo tried them (deletes first). For every caller but the system principal the reversal writes run under the object's hooks, record-change triggers and `state_machine` rule, so a row one of them refuses is listed here, as is a write that failed for any other reason. The job keeps these rows, each with its entry, in its undo log and stays undoable: undoing it again retries only them. Empty when every row was reverted. |
| **unrecorded** | `{ fromRow: integer; toRow: integer }` | optional | Set when the worker of the job went away (`IMPORT_JOB_INTERRUPTED`, or a cancelled job) while it was changing existing records, or creating records under ids of its own file: the rows that were being written then. What they wrote may be missing from the undo log, so records they name may still hold the imported values, and some of these rows may have been reverted or never reached. Undoing again does not reach them. |

### Nested Shape: `UndoImportJobResponse.failures[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Id of the record the reversal targeted |
| **action** | `Enum<'delete' \| 'restore'>` | ✅ | The reversal that did not happen: `delete` for a record the import created, `restore` for one it updated |
| **code** | `string` | ✅ | Error code the write was refused or failed with, as the single-record write door answers it |
| **error** | `string` | ✅ | Human-readable message: a refusing hook or validation rule's own sentence, or the door's withheld-fault sentence |

### Nested Shape: `UndoImportJobResponse.unrecorded`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **fromRow** | `integer` | ✅ | First of these rows, counted from 1 |
| **toRow** | `integer` | ✅ | Last of these rows |


---

