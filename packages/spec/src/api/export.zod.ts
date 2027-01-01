// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { BaseResponseSchema } from './contract.zod';
import { ValidateDataIssueSchema } from './protocol.zod';
import { DroppedFieldsEventSchema } from '../data/data-engine.zod';
import { ColumnApplyOnSchema } from '../data/column-apply-on.zod';
import { MatchFieldsSchema } from './batch.zod';

/**
 * Data Export & Import Protocol
 *
 * Defines the export file formats, import validation, template-based field
 * mapping, and the asynchronous import-job contracts.
 *
 * Industry alignment: Salesforce Data Export, Airtable CSV Export,
 * Dynamics 365 Data Management.
 *
 * The export the platform serves is the synchronous streaming door
 * `GET /api/v1/data/:object/export`, which answers the file itself as CSV,
 * JSON or XLSX. `POST /api/v1/data/:object/export` is the same door with the
 * same parameters in a JSON body, for a filter too long for an address; it
 * answers the file too, never a job. The asynchronous export-job API that used
 * to be declared here (export jobs, their progress / download / list shapes,
 * scheduled exports and `ExportApiContracts`) was never served by any route and
 * was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove); a recurring
 * export is a `Job` whose handler you write.
 */

// ==========================================
// 1. Export Format & Configuration
// ==========================================

/**
 * Export Format Enum
 * Supported file formats for data export.
 */
import { lazySchema } from '../shared/lazy-schema';
export const ExportFormat = z.enum([
  'csv',
  'json',
  'jsonl',
  'xlsx',
  'parquet',
]);
export type ExportFormat = z.input<typeof ExportFormat>;

// [#40029] Declared in the zod-free `./export-limit`, so a browser's first
// load reads it without the schema graph.
export { EXPORT_MAX_ROWS } from './export-limit';

// ==========================================
// 2. Export Job API — RETIRED (#17158)
// ==========================================

/*
 * The export-job API family was DELETED here in @objectstack/spec 17 (ADR-0049
 * enforce-or-remove; maintainer ruling A on #17158, landing route A). It
 * declared an asynchronous export API — `ExportJobStatus`,
 * `CreateExportJobRequest` / `CreateExportJobResponse`, `ExportJobProgress`,
 * `ScheduledExport`, `GetExportJobDownloadRequest` / `GetExportJobDownloadResponse`,
 * `ListExportJobsRequest` / `ExportJobSummary` / `ListExportJobsResponse`,
 * `ScheduleExportRequest` / `ScheduleExportResponse` and the
 * `ExportApiContracts` route map (formerly sections 2 and 5–9 of this file) —
 * that nothing served: no route under `/api/v1/data/export`, at the time no
 * `POST` on `/api/v1/data/:object/export`, no provider for the `IExportService` contract
 * that retired with it, and no reader in any repo. Each def is registered in
 * `RETIRED_DEFS_BY_MAJOR[18]`; the D3 semantic entry
 * `export-job-family-retired` carries the prescription.
 *
 * The export that IS served is the synchronous streaming door
 * `GET /api/v1/data/:object/export` (`@objectstack/rest`), which answers CSV,
 * JSON or XLSX (its own `format` read, not `ExportFormat` above), and since
 * #44103 its `POST` twin, which carries the same parameters in a JSON body and
 * answers the same file. That `POST` is not the one retired here: it reads no
 * `CreateExportJobRequest` and creates no job. A recurring
 * export is a `Job` whose handler you write (`Job.schedule.expression`,
 * `system/job.zod.ts`).
 */

// ==========================================
// 3. Import Validation & Deduplication
// ==========================================

/**
 * Import Validation Mode
 */
export const ImportValidationMode = z.enum([
  'strict',      // Reject entire import on any validation error
  'lenient',     // Skip invalid records, import valid ones
  'dry_run',     // Validate all records without persisting
]);
export type ImportValidationMode = z.input<typeof ImportValidationMode>;

/**
 * Deduplication Strategy
 * How to handle duplicate records during import.
 */
export const DeduplicationStrategy = z.enum([
  'skip',           // Skip duplicates (keep existing)
  'update',         // Update existing with import data
  'create_new',     // Create new record even if duplicate
  'fail',           // Fail the import if duplicates found
]);
export type DeduplicationStrategy = z.input<typeof DeduplicationStrategy>;

/**
 * Import Validation Config Schema
 * Configuration for validating and deduplicating imported data.
 *
 * @example
 * {
 *   mode: 'lenient',
 *   deduplication: { strategy: 'update', matchFields: ['email', 'external_id'] },
 *   maxErrors: 50,
 *   trimWhitespace: true,
 * }
 */
export const ImportValidationConfigSchema = lazySchema(() => z.object({
  mode: ImportValidationMode.default('strict')
    .describe('Validation mode for the import'),
  deduplication: z.object({
    strategy: DeduplicationStrategy.default('skip')
      .describe('How to handle duplicate records'),
    matchFields: z.array(z.string()).min(1)
      .describe('Fields used to identify duplicates (e.g., "email", "external_id")'),
  }).optional().describe('Deduplication configuration'),
  maxErrors: z.number().int().min(1).default(100)
    .describe('Maximum validation errors before aborting'),
  trimWhitespace: z.boolean().default(true)
    .describe('Trim leading/trailing whitespace from string fields'),
  dateFormat: z.string().optional()
    .describe('Expected date format in import data (e.g., "YYYY-MM-DD")'),
  nullValues: z.array(z.string()).optional()
    .describe('Strings to treat as null (e.g., ["", "N/A", "null"])'),
}));
export type ImportValidationConfig = z.input<typeof ImportValidationConfigSchema>;
/** Post-parse shape of {@link ImportValidationConfig} — defaults applied, transforms run (ADR-0122). */
export type ImportValidationConfigParsed = z.infer<typeof ImportValidationConfigSchema>;

/**
 * Import Validation Result Schema
 * Summary of the import validation pass.
 */
export const ImportValidationResultSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    totalRecords: z.number().int().describe('Total records in import file'),
    validRecords: z.number().int().describe('Records that passed validation'),
    invalidRecords: z.number().int().describe('Records that failed validation'),
    duplicateRecords: z.number().int().describe('Duplicate records detected'),
    errors: z.array(z.object({
      row: z.number().int().describe('Row number in the import file'),
      field: z.string().optional().describe('Field that failed validation'),
      code: z.string().describe('Validation error code'),
      message: z.string().describe('Validation error message'),
    })).describe('List of validation errors'),
    preview: z.array(z.record(z.string(), z.unknown())).optional()
      .describe('Preview of first N valid records (for dry_run mode)'),
  }),
}));
export type ImportValidationResult = z.input<typeof ImportValidationResultSchema>;
/** Post-parse shape of {@link ImportValidationResult} — defaults applied, transforms run (ADR-0122). */
export type ImportValidationResultParsed = z.infer<typeof ImportValidationResultSchema>;

// ==========================================
// 4. Export/Import Template
// ==========================================

/**
 * Field Mapping Entry Schema
 * Maps a source field to a target field with optional transformation.
 */
export const FieldMappingEntrySchema = lazySchema(() => z.object({
  sourceField: z.string().describe('Field name in the source data (import) or object (export)'),
  targetField: z.string().describe('Field name in the target object (import) or file column (export)'),
  targetLabel: z.string().optional().describe('Display label for the target column (export)'),
  transform: z.enum(['none', 'uppercase', 'lowercase', 'trim', 'date_format', 'lookup'])
    .default('none')
    .describe('Transformation to apply during mapping'),
  defaultValue: z.unknown().optional()
    .describe('Default value if source field is null/empty'),
  required: z.boolean().default(false)
    .describe('Whether this field is required (import validation)'),
  applyOn: ColumnApplyOnSchema.default('always')
    .describe(
      'When an import writes this column. `always` (default) writes it on every row the import ' +
      'creates or updates. `create` writes it only when the row is created: an `upsert` that ' +
      'matches an existing record leaves that record\'s value as it is, and an `update` import ' +
      'never writes it, so re-running one upsert refreshes the `always` columns without ' +
      'reverting state written since the first run. A create-only column is still read for ' +
      'matching: the match key a row was found by stays in that row\'s update.',
    ),
}));
export type FieldMappingEntry = z.input<typeof FieldMappingEntrySchema>;
/** Post-parse shape of {@link FieldMappingEntry} — defaults applied, transforms run (ADR-0122). */
export type FieldMappingEntryParsed = z.infer<typeof FieldMappingEntrySchema>;

/**
 * Export/Import Template Schema
 * Reusable template for predefined field mappings.
 *
 * @example
 * {
 *   name: 'account_export_v1',
 *   label: 'Account Export (Standard)',
 *   object: 'account',
 *   direction: 'export',
 *   mappings: [
 *     { sourceField: 'name', targetField: 'Company Name' },
 *     { sourceField: 'email', targetField: 'Email', transform: 'lowercase' },
 *   ],
 * }
 */
export const ExportImportTemplateSchema = lazySchema(() => z.object({
  id: z.string().optional().describe('Template ID (generated on save)'),
  name: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe('Template machine name (snake_case)'),
  label: z.string().describe('Human-readable template label'),
  description: z.string().optional().describe('Template description'),
  object: z.string().describe('Target object name'),
  direction: z.enum(['import', 'export', 'bidirectional'])
    .describe('Template direction'),
  format: ExportFormat.optional().describe('Default file format for this template'),
  mappings: z.array(FieldMappingEntrySchema).min(1)
    .describe('Field mapping entries'),
  createdAt: z.string().datetime().optional().describe('Template creation timestamp'),
  updatedAt: z.string().datetime().optional().describe('Last update timestamp'),
  createdBy: z.string().optional().describe('User who created the template'),
}));
export type ExportImportTemplate = z.input<typeof ExportImportTemplateSchema>;
/** Post-parse shape of {@link ExportImportTemplate} — defaults applied, transforms run (ADR-0122). */
export type ExportImportTemplateParsed = z.infer<typeof ExportImportTemplateSchema>;

// ==========================================
// 4b. Import Request / Result (POST /data/:object/import)
// ==========================================

/**
 * Import Write Mode
 * How each incoming row is committed against existing data.
 */
export const ImportWriteMode = z.enum([
  'insert',   // Always create a new record (default; ignores matchFields)
  'update',   // Update an existing record matched by matchFields; skip if none
  'upsert',   // Update when matched by matchFields, else create
]);
export type ImportWriteMode = z.input<typeof ImportWriteMode>;

/**
 * Field Mapping (import)
 * Either a compact `{ sourceColumn: targetField }` record, or the richer
 * `FieldMappingEntry[]` form (per-column transform + default + required).
 */
export const ImportMappingSchema = lazySchema(() => z.union([
  z.record(z.string(), z.string()),
  z.array(FieldMappingEntrySchema),
]));
export type ImportMapping = z.input<typeof ImportMappingSchema>;
/** Post-parse shape of {@link ImportMapping} — defaults applied, transforms run (ADR-0122). */
export type ImportMappingParsed = z.infer<typeof ImportMappingSchema>;

/**
 * Import Request Schema
 * Body for `POST /api/v1/data/:object/import`.
 *
 * The server coerces every cell to its storage value using the object's field
 * metadata (booleans, numbers, dates→ISO, select label→code, lookup name→id),
 * so the client sends raw spreadsheet values plus an optional column mapping.
 *
 * @example
 * {
 *   format: 'csv', csv: 'Name,Owner,Stage\nAcme,jane@x.com,Won',
 *   mapping: { Name: 'name', Owner: 'owner', Stage: 'stage' },
 *   writeMode: 'upsert', matchFields: ['name'],
 * }
 */
export const ImportRequestSchema = lazySchema(() => z.object({
  format: z.enum(['csv', 'json', 'xlsx']).optional()
    .describe('Payload shape: csv text, a rows[] array, or a base64 xlsx (inferred when omitted)'),
  csv: z.string().optional().describe('CSV text (when format = csv)'),
  rows: z.array(z.record(z.string(), z.unknown())).optional()
    .describe('Row objects (when format = json)'),
  xlsxBase64: z.string().optional()
    .describe('Base64-encoded .xlsx workbook bytes (when format = xlsx); parsed server-side'),
  sheet: z.union([z.string(), z.number().int()]).optional()
    .describe('Worksheet name or 1-based index to read (xlsx; defaults to the first sheet)'),
  mapping: ImportMappingSchema.optional()
    .describe('Source column → target field mapping'),
  mappingName: z.string().optional()
    .describe(
      'Name of a registered `mapping` metadata artifact to apply; the server resolves it '
      + '(org-scoped rows first, then env-wide) and projects columns through it. Mutually '
      + 'exclusive with an inline `mapping` — supplying both is refused (400 CONFLICTING_MAPPING).',
    ),
  dryRun: z.boolean().default(false)
    .describe(
      'Validate + coerce every row without persisting. The verdict is the engine\'s own write-path ' +
      'validation, with one boundary an author should know: a preview runs NO automations. Hooks never ' +
      'fire in a dry run — a preview that executed user-authored side effects (mail, outbound ' +
      'calls, writes to other objects) would be the retired `validateOnly` defect in a new spelling. So with ' +
      '`runAutomations: true`, on an object with a `beforeInsert` / `beforeUpdate` hook the app declares, a blank ' +
      'the hook may fill is not refused: the row is `ok`, and its `warnings` name the field. A blank only a hook ' +
      'registered in code would fill is still refused. For hook-derived fields the real write is authoritative.',
    ),
  writeMode: ImportWriteMode.default('insert')
    .describe('insert / update / upsert semantics'),
  matchFields: MatchFieldsSchema.optional()
    .describe(
      'Fields that identify an existing record (required for update/upsert). Either one key set ' +
      '(`[\'email\']`), or an ordered list of key sets (`[[\'credit_code\'], [\'country\', ' +
      '\'registration_no\']]`) for a sheet whose rows are identified in different ways: each row ' +
      'is matched by the first set whose fields are all non-blank on that row, and only by that ' +
      'set. A row blank on every set fails with `BLANK_MATCH_KEY` instead of being created or ' +
      'skipped, so `skipBlankMatchKey` cannot be combined with key sets. With one key set, a row may leave ' +
      'blank the fields of it that a named mapping\'s `blankKeyFields` lists; they are not read with ordered ' +
      'key sets. A set that matches more ' +
      'than one record fails the row with `AMBIGUOUS_MATCH`, as one key set does. Rows of one ' +
      'import that carry the same key (the key set each row is matched by, with its cell values ' +
      'as coerced, so an option label and its value are one key) all fail with ' +
      '`DUPLICATE_MATCH_KEY`, naming every row that carries it, and none of them is written, on a ' +
      'dry run as on the import: keep one row per key. A key that is unique inside a company is matched in the ' +
      'company of the row, the one a create of the row would get, and the company is part of the key: one ' +
      'number in two companies is two records. Where the key is unique inside a company, a row whose ' +
      'company comes from a record that an earlier row creates is read only in its turn: of two such rows the ' +
      'first is written and the later one fails with `DUPLICATE_MATCH_KEY`. A row whose value for a key field is an object ' +
      'or an array (a JSON row can carry one) fails with `NON_SCALAR_MATCH_KEY`: it is never matched and ' +
      'never created, on a dry run as on the import. So does a row matched by a number field whose value ' +
      'the field cannot hold exactly (an integer past 2^53, or a decimal with more digits than a ' +
      'double carries), with `INEXACT_MATCH_KEY`: rounded, it would match another record, so keep numbers ' +
      'that long in a text field. So does a row matched by any other field sent a JSON number past 2^53. A ' +
      'decimal sent as a JSON number, or a number cell of an xlsx file matched by a text field, has lost ' +
      'those digits before it is read, so it is matched as the number it reads as: send long numbers as ' +
      'strings, or in text cells. In `update` / `upsert`, a key (this field, or the ' +
      'named mapping\'s `upsertKey` it falls back to) naming a field that holds a list or a structured ' +
      'value — a `multiple: true` select, radio, lookup, user, file or image field, a `multiselect`, ' +
      '`checkboxes` or `tags` field, or a `json`, `composite`, `repeater`, `record`, `location`, ' +
      '`address` or `vector` field, the population `isMultiValueField` and `STRUCTURED_JSON_TYPES` ' +
      'define — is refused with `400 INVALID_REQUEST` before any row is matched or written, on a dry run ' +
      'as on the import, naming each such field (match on single-value fields: a code, a name, an email); ' +
      'a key naming no such field but a declared part of an address field (`mailing_address.street`) is ' +
      'refused the same way, naming the first such part; ' +
      'a caller that hands rows to ' +
      'the import runner without this door (a mapping\'s connector pull) gets every row failed with ' +
      '`VALIDATION_ERROR` instead, its `error` the `import_multi_value_match_key` catalog sentence ' +
      'naming the fields by label, in the caller\'s locale when the caller carries one and English ' +
      'otherwise (a pull carries none); a deployment override reaches it only where the caller passes ' +
      'a translator, which the pulls do not.',
    ),
  runAutomations: z.boolean().default(true)
    .describe(
      'Fire triggers/hooks for each imported row. ON by default, and opting out must be ' +
      'explicit: automations always ran on import historically (the engine ignored this flag ' +
      'until this flag was honoured), so omitting the key runs them. This matches platform ' +
      'convention (Salesforce fires triggers on import by default). Only the system principal (an ' +
      'in-process caller such as a seed or migration job) may send `runAutomations: false`, because ' +
      'it takes the object\'s triggers and metadata-bound hooks, its approvals and record freezes ' +
      'among them, off every row: the import doors refuse it from every other caller, every ' +
      'signed-in user and administrator included, with `403 PERMISSION_DENIED` before any row is ' +
      'read. One boundary: a `dryRun` preview runs NO automations whatever this flag says.',
    ),
  treatAsHistorical: z.boolean().default(false)
    .describe('Import as established historical facts. Two effects, both off by default so a normal import is unchanged: (1) skip the state_machine rule so mid-lifecycle rows (e.g. already-closed tickets, closed_won deals) are not rejected by initialStates; and (2) preserve the original audit timeline — keep the supplied created_at / updated_at / updated_by and author-declared business readonly fields (e.g. closed_at, resolved_by) instead of stamping-now / stripping them. Undoing a historical import mirrors (2): the captured pre-import values are restored verbatim rather than re-stamped. Only the system principal (an in-process caller such as a seed or migration job) may send `treatAsHistorical: true`: the import doors refuse it from every other caller, every signed-in user and administrator included, with `403 PERMISSION_DENIED` before any row is read.'),
  trimWhitespace: z.boolean().default(true)
    .describe('Trim leading/trailing whitespace from string cells'),
  nullValues: z.array(z.string()).optional()
    .describe('Strings treated as null/blank (besides empty string)'),
  createMissingOptions: z.boolean().default(false)
    .describe(
      'Keep a select / radio / multiselect cell that matches none of the field\'s options instead of ' +
      'failing the row. The cell is stored as written (trimmed; for a multi-value cell, each unmatched item), ' +
      'and the engine\'s option check admits exactly the values this import kept, on this import\'s writes ' +
      '(dry run included). The field\'s option list is not changed: a later write that sends the field is ' +
      'judged against the options again, while one that leaves the field out is not affected. A field bound ' +
      'to a shared picklist that did not resolve is still refused.',
    ),
  skipBlankMatchKey: z.boolean().default(false)
    .describe('Skip rows whose matchFields are blank (default: upsert creates them, update skips them). A row that holds a value in at least one key field, and is blank only in fields that a named mapping\'s `blankKeyFields` lists, has a key and is not skipped. One key set only: with ordered key sets a row blank on every set is a row error.'),
}).refine((body) => !(body.mappingName && body.mapping), {
  // Same exclusion the route enforces (400 CONFLICTING_MAPPING in
  // `packages/rest/src/import-prepare.ts`) — surfaced at authoring time for
  // anyone building the body through the schema. The route check stays: it
  // parses the raw body itself, so the wire-level refusal never depends on
  // callers having used this schema.
  message: 'Provide either mappingName or an inline mapping, not both',
  path: ['mappingName'],
}).refine((body) => !(body.skipBlankMatchKey && isMatchKeySets(body.matchFields)), {
  // Same refusal the route answers (400 INVALID_REQUEST in
  // `packages/rest/src/import-prepare.ts`): ordered key sets report a row
  // blank on every set as a row error, so a request asking to skip such rows
  // silently contradicts the form it chose.
  message: 'skipBlankMatchKey applies to one key set only; with ordered key sets a row blank on every set is reported as a row error',
  path: ['skipBlankMatchKey'],
}));

/**
 * Whether an import's `matchFields` uses the ordered key-set form
 * (`string[][]`) rather than one key set (`string[]`).
 */
export function isMatchKeySets(matchFields: unknown): matchFields is string[][] {
  return Array.isArray(matchFields) && matchFields.length > 0 && matchFields.every((set) => Array.isArray(set));
}
export type ImportRequest = z.input<typeof ImportRequestSchema>;
/** Post-parse shape of {@link ImportRequest} — defaults applied, transforms run (ADR-0122). */
export type ImportRequestParsed = z.infer<typeof ImportRequestSchema>;

/**
 * Import Row Result
 * Per-row outcome so a UI can render an import report and offer a failed-row
 * re-export.
 *
 * Four optional report keys ride on an `ok` row, and none changes its
 * `ok` / `action`:
 *
 * - `code` and `error` are the failure keys of a `failed` row, and note on a
 *   `created` or `updated` one what went wrong after it was stored: a roll-up
 *   that was not recomputed (`code` alone), or an answer that a hook of the app
 *   spoiled (both). A `skipped` row carries in `code` why it was skipped.
 * - `warnings` was SERVED before it was declared: the import runner's
 *   dry-run branch (`packages/core/src/utils/import-runner.ts`) copies the
 *   admitted findings of the engine's validate verdict onto the row, and both the
 *   synchronous route and the async job's results carry it (the synchronous
 *   route is pinned at the wire by
 *   `packages/rest/src/import-dryrun-parity.test.ts`; no test reads it off the
 *   async job's results). Undeclared, it was
 *   invisible to every reader typed by this schema, and
 *   `ImportRowResultSchema.parse` stripped it.
 * - `droppedFields` is per row rather than import-wide, so the report keeps
 *   which row dropped what. The engine reports its strips per row (the
 *   verdict `validateData` answers each row with, the outcome `insertManyData`
 *   answers it with, and the single-row create/update response), and the
 *   import runner (`packages/core/src/utils/import-runner.ts`) copies that
 *   report onto the row verbatim, on the dry run and on the commit. Two
 *   places it cannot, which is why the describe says an absent key does not
 *   prove nothing was dropped: a create batched through `createManyData`,
 *   whose report is a batch-level union that names no row; and the
 *   primary-key strip of a row the import UPDATES, and a `readonlyWhen` lock
 *   on a stored value the caller cannot read, which an `update`-mode preview
 *   does not judge (see `ValidateDataResponseSchema`), so that row's dry run
 *   can name fewer fields than its commit. The element
 *   IS {@link DroppedFieldsEventSchema}, so the `reason` vocabulary is the
 *   engine's — ⛔ never a second enum here.
 *
 * One optional report key rides on a `failed` row: `errors`, every cell error
 * of that row, so one import tells the user about every bad cell instead of
 * one per re-import. The first-error keys `field`, `code` and `error` stay and
 * keep naming element 0, so a reader of those keys is unchanged. The element
 * IS {@link ValidateDataIssueSchema}, the shape the row's `warnings` and the
 * validate verdict's `errors` already use, rather than a third issue shape: a
 * cell error is `{ field, code, message }`, and it never carries the
 * advisory-only `rule` / `severity`.
 */
export const ImportRowResultSchema = lazySchema(() => z.object({
  row: z.number().int().describe('1-based row number in the source data'),
  ok: z.boolean().describe('Whether the row succeeded'),
  action: z.enum(['created', 'updated', 'skipped', 'failed'])
    .describe('What happened to the row'),
  id: z.string().optional().describe('Record id (created/updated rows). With a mapping that declares `children`, the id of the document the row belongs to'),
  field: z.string().optional().describe('Field that caused a coercion/validation error (element 0 of `errors` when present)'),
  code: z.string().optional().describe('Error code (failed rows; element 0 of `errors` when present). On a `created` or `updated` row, the code of what went wrong after the row was stored. On a `skipped` row, why it was skipped: nothing was stored'),
  error: z.string().optional().describe('Human-readable error message (failed rows; element 0 of `errors` when present). On an `ok` row, a note: the row is stored, but a hook of the app left an answer the write cannot give, so do not send the row again. In an async job\'s `results`, an ok row\'s note reaches the reader only if the row falls inside that capped, failures-first sample'),
  errors: z.array(ValidateDataIssueSchema).optional().describe(
    'Every cell error of a failed row, one element per failed cell, in the validate verdict\'s issue shape '
    + '(`field`, `code`, `message`). The list holds the import\'s cell-coercion errors, and a cell error never '
    + 'carries the advisory-only `rule` or `severity`. A `reference_out_of_scope` cell error also carries '
    + '`scope`: the row\'s own columns the lookup was resolved within, each with the cell the row gave it. '
    + 'A `reference_not_found` one carries `perCompany: true` where each company can have its own such number and '
    + 'the company of the row does not settle which one is meant. '
    + 'Present only on a failed row that has at least one cell error, so a row '
    + 'that failed for another reason (a duplicate or ambiguous match key, say) omits it. The first-error keys '
    + '`field`, `code` and `error` stay and name element 0, so a reader of those keys sees the same answer '
    + 'as before. A server that does not produce this list omits the key, and the row then reports its first '
    + 'error only.',
  ),
  warnings: z.array(ValidateDataIssueSchema).optional().describe(
    'Findings that do not refuse the row, copied verbatim from the validate verdict\'s row '
    + '`warnings`: ADR-0104 value shapes under a warn-first posture, each blank field a hook of the app may still '
    + 'fill (`code` `required`, `ERR_UNIT_CODE_REQUIRED` or `ERR_CURRENCY_CODE_REQUIRED`; the import refuses the row '
    + 'if the field stays blank), then the hits of advisory validation rules '
    + '(`severity: \'warning\'` or `\'info\'`, each naming its `rule` and `severity`). Set only on a dry-run row '
    + 'the verdict accepted: the write would store the row, except that a row with a blank named here is stored '
    + 'only if the app fills that blank with a value the write accepts. A committed row does not carry '
    + 'it: the import does not copy a write answer\'s `warnings` onto the row. In an async job\'s `results`, an '
    + 'ok row\'s warnings reach the reader only if the row falls inside that capped, failures-first sample. '
    + 'The import adds its own `judged_on_import` for what only the import itself can settle: once per unique key, on the first row it is true of, '
    + 'that duplicates were looked for among the records the caller can read, or could not be looked for. '
    + 'With a mapping that declares `children`, the first row of a document that has lines in the file also carries it: '
    + 'what reads the stored document was not checked, so the write may still refuse it.',
  ),
  droppedFields: z.array(DroppedFieldsEventSchema).optional().describe(
    'Write-observability: caller-supplied fields the engine LEGALLY strips from THIS row, one event per '
    + 'reason, in the engine\'s own `droppedFields` shape and reason vocabulary. A committed row reports the '
    + 'strips its write made. A dry-run row reports the strips its preview runs, which for a row the import '
    + 'would update excludes the primary-key strip, and a `readonlyWhen` lock that reads a stored value the '
    + 'caller cannot read is not judged, so that row can name fewer fields than '
    + 'its commit. The row still succeeds: '
    + '`ok` and `action` are unchanged. Present only when at least one field was dropped. A server or write '
    + 'path that does not produce this report omits the key too, so an absent key alone does not prove nothing was '
    + 'dropped. In an async job\'s `results`, an ok row\'s drops reach the reader only if the row falls '
    + 'inside that capped, failures-first sample.',
  ),
}));
export type ImportRowResult = z.input<typeof ImportRowResultSchema>;

/** [#44963] Beside the row counts of a mapping with `children`, whose rows are lines. On a dry run, what the import would do. */
const importDocumentCounts = () => ({
  documents: z.object({
    total: z.number().int().describe('Documents the rows were read as'),
    created: z.number().int().describe('Documents created, each with its lines'),
    updated: z.number().int().describe('Stored documents changed'),
    skipped: z.number().int().describe('Documents skipped whole: in `update` mode, one that is not stored'),
    failed: z.number().int().describe('Documents refused whole: neither the document nor any line of it was written'),
  }).optional().describe('What became of the documents. Only on an import whose mapping declares `children`; on a job, once its import ran to its end, or was cancelled while it ran; one that broke off with an error, or was cancelled before it began, has neither, unless its own server ended it because it could no longer store the progress'),
  lines: z.object({
    created: z.number().int().describe('Lines created'),
    deleted: z.number().int().describe('Stored lines removed, because the lines of the file take their place (`absentLines`)'),
  }).optional().describe('What became of their lines. There whenever `documents` is'),
});

/**
 * Import Response Schema
 * Aggregate summary + per-row results returned by the import route.
 */
export const ImportResponseSchema = lazySchema(() => z.object({
  object: z.string().describe('Target object name'),
  dryRun: z.boolean().describe('Whether this was a validate-only pass'),
  writeMode: ImportWriteMode.describe('Write mode used'),
  total: z.number().int().describe('Rows processed'),
  ok: z.number().int().describe('Rows that succeeded'),
  errors: z.number().int().describe('Rows that failed'),
  created: z.number().int().describe('Rows that created a new record'),
  updated: z.number().int().describe('Rows that updated an existing record'),
  skipped: z.number().int().describe('Rows skipped (no match in update mode, etc.)'),
  ...importDocumentCounts(),
  results: z.array(ImportRowResultSchema).describe('Per-row outcomes'),
}));
export type ImportResponse = z.input<typeof ImportResponseSchema>;

// ==========================================
// 4b. Asynchronous Import Jobs
// ==========================================

/**
 * Hard ceiling on rows accepted by a single async import job. The client sends
 * the whole payload in one request (rows[] or a base64 xlsx); this caps memory
 * and worker time. Files larger than this must be split client-side.
 */
export const IMPORT_JOB_MAX_ROWS = 50_000;

/**
 * Import Job Status — the states the import worker actually moves a job
 * through (`succeeded`, not `completed`, is the success terminal).
 *
 * `succeeded` and `failed` split on whether the job accomplished anything, not
 * on whether some row failed (maintainer ruling B, record 6509036166). A job
 * that had at least one row and created, updated or skipped none of them ends
 * `failed`, as does a job aborted on a fatal error. A job with no rows, a job
 * whose every row was skipped and a job whose rows only partly failed end
 * `succeeded`. A dry run follows the same rule. A cancel wins over that
 * counting rule, so over both of its outcomes, but not over a fatal abort: an
 * error thrown after the job was cancelled still ends it `failed`.
 *
 * A job whose worker is gone, because the server restarted or was replaced in
 * mid-run, ends `failed` too, with `code` `IMPORT_JOB_INTERRUPTED` and the
 * counts it reached. The rows it wrote stay, and the job is undoable if it
 * kept an undo log; what the undo cannot vouch for, it names (`unrecorded` in
 * its answer). A job the caller had already cancelled stays `cancelled`.
 */
export const ImportJobStatus = z.enum([
  'pending',    // Row persisted, worker not yet started
  'running',    // Worker streaming through the batch
  'succeeded',  // Finished with a row created, updated or skipped, or with no rows (other rows may still have per-row errors)
  'failed',     // Aborted on a fatal error, cut off when its worker went away, or every row failed (rows existed and none was created, updated or skipped)
  'cancelled',  // Cancelled by the caller before completion
]);
export type ImportJobStatus = z.input<typeof ImportJobStatus>;

/**
 * Create Import Job Request — body for `POST /api/v1/data/:object/import/jobs`.
 * Identical to the synchronous {@link ImportRequestSchema} payload; the only
 * difference is the endpoint processes it in the background and streams
 * progress instead of blocking until done.
 */
export const CreateImportJobRequestSchema = ImportRequestSchema;
export type CreateImportJobRequest = z.input<typeof CreateImportJobRequestSchema>;
/** Post-parse shape of {@link CreateImportJobRequest} — defaults applied, transforms run (ADR-0122). */
export type CreateImportJobRequestParsed = z.infer<typeof CreateImportJobRequestSchema>;

/**
 * Create Import Job Response — the freshly-created job's id + initial status.
 */
export const CreateImportJobResponseSchema = lazySchema(() => z.object({
  jobId: z.string().describe('Import job id — poll progress/results with this'),
  object: z.string().describe('Target object name'),
  status: ImportJobStatus.describe('Initial job status (usually "pending")'),
  total: z.number().int().describe('Rows accepted for processing'),
  createdAt: z.string().describe('Job creation timestamp (ISO 8601)'),
}));
export type CreateImportJobResponse = z.input<typeof CreateImportJobResponseSchema>;

/** One row an undo did not revert, as the undo's answer and the job's progress list it. */
const importUndoFailures = () => z.array(z.object({
  id: z.string().describe('Id of the record the reversal targeted'),
  action: z.enum(['delete', 'restore']).describe('The reversal that did not happen: `delete` for a record the import created, `restore` for one it updated'),
  code: z.string().describe('Error code the write was refused or failed with, as the single-record write door answers it'),
  error: z.string().describe('Human-readable message: a refusing hook or validation rule\'s own sentence, or the door\'s withheld-fault sentence'),
}));

/** The rows of the file an undo cannot vouch for. */
const importUndoUnrecorded = () => z.object({
  fromRow: z.number().int().describe('First of these rows, counted from 1'),
  toRow: z.number().int().describe('Last of these rows'),
});

/** How far the last undo of a job got. */
const importUndoProgress = () => z.object({
  state: z.enum(['running', 'interrupted', 'finished']).describe(
    '`running`: the undo goes on in the background. `interrupted`: it was cut off (for example by a server restart) '
    + 'and nothing resumes it; undoing again goes on with the rows that remain. `finished`: it tried every row',
  ),
  startedAt: z.string().describe('When the undo started (ISO 8601)'),
  total: z.number().int().describe('Rows the undo set out to revert'),
  processed: z.number().int().describe('Rows it has tried so far, reverted or not'),
  deleted: z.number().int().describe('Created records deleted. A record that no longer existed counts as reverted, and not here'),
  restored: z.number().int().describe('Updated records restored to pre-import values'),
  failed: z.number().int().describe('Rows it tried and did not revert'),
});

/**
 * Import Job Progress — the live counters a client polls while the job runs,
 * and while an undo of it runs (`undo`).
 */
export const ImportJobProgressSchema = lazySchema(() => z.object({
  jobId: z.string().describe('Import job id'),
  object: z.string().describe('Target object name'),
  status: ImportJobStatus.describe('Current job status'),
  dryRun: z.boolean().describe('Whether this is a validate-only pass'),
  writeMode: ImportWriteMode.describe('Write mode used'),
  total: z.number().int().describe('Total rows to process'),
  processed: z.number().int().describe('Rows processed so far'),
  created: z.number().int().describe('Rows that created a new record'),
  updated: z.number().int().describe('Rows that updated an existing record'),
  skipped: z.number().int().describe('Rows skipped'),
  errors: z.number().int().describe('Rows that failed'),
  ...importDocumentCounts(),
  percentComplete: z.number().min(0).max(100).describe('processed / total as a percentage'),
  undoable: z.boolean().describe('Whether this job can still be logically rolled back: undo log captured, terminal state, no undo running, and rows left that an undo can revert. A `cancelled` job counts as terminal once `completedAt` is set, because its worker may write until then.'),
  revertedAt: z.string().optional().describe('When the job was undone / rolled back (ISO 8601): set only once every row is reverted. An undo that a row refused sets nothing, and the job stays undoable for those rows. One that could not vouch for every row (`unrecorded` in its answer) sets nothing either, and with nothing left to revert the job is not undoable any more.'),
  undo: importUndoProgress().extend({
    failures: importUndoFailures().optional().describe('Set once the undo is not running: one entry per row it tried and did not revert, as the undo\'s own answer lists them'),
    unrecorded: importUndoUnrecorded().optional().describe('Set once the undo is not running, on a job whose undo cannot vouch for every row, as in the undo\'s own answer'),
  }).optional().describe('The last undo of this job: how far it got, and what it left. Absent on a job nobody has undone'),
  error: z.string().optional().describe(
    'Why the job failed (when status = failed): the fatal error that aborted it, or, when every row failed, '
    + 'one sentence pointing at the job\'s `results`, which carry each row\'s reason, or, when the job was '
    + 'interrupted, how far it got',
  ),
  code: z.string().optional().describe(
    'Error code beside `error`, for a client that words the reason itself. Set when the job was interrupted: '
    + '`IMPORT_JOB_INTERRUPTED`, its worker went away in mid-run (for example a server restart). Absent on a job '
    + 'that failed for another reason, or did not fail',
  ),
  startedAt: z.string().optional().describe('Processing start timestamp (ISO 8601)'),
  completedAt: z.string().optional().describe('Completion timestamp (ISO 8601)'),
  createdAt: z.string().describe('Job creation timestamp (ISO 8601)'),
}));
export type ImportJobProgress = z.input<typeof ImportJobProgressSchema>;

/**
 * Import Job Results — the progress payload plus a capped sample of per-row
 * outcomes (failures first) so a UI can render the report / failed-row export.
 *
 * The sample is the whole of what an async reader gets per row: a report that
 * rides on an `ok` row (`droppedFields`, `warnings`) is visible only for the
 * ok rows that fit inside the cap after every failure. The cap itself is the
 * REST server's, and this contract does not change it.
 */
export const ImportJobResultsSchema = lazySchema(() => ImportJobProgressSchema.extend({
  results: z.array(ImportRowResultSchema).describe(
    'Capped sample of per-row outcomes, failures first. An ok row, and any `droppedFields` or `warnings` it '
    + 'carries, reaches this reader only if it falls inside the sample; `resultsTruncated` says whether the '
    + 'sample is partial, and the job counters count every row.',
  ),
  resultsTruncated: z.boolean().describe('Whether `results` is a capped sample of a larger set'),
}));
export type ImportJobResults = z.input<typeof ImportJobResultsSchema>;

/**
 * List Import Jobs Request — query params for the history endpoint.
 */
export const ListImportJobsRequestSchema = lazySchema(() => z.object({
  object: z.string().optional().describe('Filter to one target object'),
  status: ImportJobStatus.optional().describe('Filter by job status'),
  limit: z.number().int().min(1).max(200).default(50).describe('Max rows to return'),
  offset: z.number().int().min(0).default(0).describe('Pagination offset'),
}));
export type ListImportJobsRequest = z.input<typeof ListImportJobsRequestSchema>;
/** Post-parse shape of {@link ListImportJobsRequest} — defaults applied, transforms run (ADR-0122). */
export type ListImportJobsRequestParsed = z.infer<typeof ListImportJobsRequestSchema>;

/** One row in the import-job history list. */
export const ImportJobSummarySchema = lazySchema(() => z.object({
  jobId: z.string().describe('Import job id'),
  object: z.string().describe('Target object name'),
  status: ImportJobStatus.describe('Job status'),
  total: z.number().int().describe('Total rows'),
  processed: z.number().int().describe('Rows processed'),
  created: z.number().int().describe('Rows created'),
  updated: z.number().int().describe('Rows updated'),
  skipped: z.number().int().describe('Rows skipped'),
  errors: z.number().int().describe('Rows failed'),
  createdAt: z.string().describe('Job creation timestamp (ISO 8601)'),
  completedAt: z.string().optional().describe('Completion timestamp (ISO 8601)'),
  undoable: z.boolean().describe('Whether this job can still be logically rolled back'),
  undo: importUndoProgress().optional().describe('The last undo of this job: how far it got. Absent on a job nobody has undone. The job\'s progress lists the rows it did not revert'),
  revertedAt: z.string().optional().describe('When the job was undone / rolled back (ISO 8601): set only once every row is reverted. An undo that a row refused sets nothing, and the job stays undoable for those rows. One that could not vouch for every row (`unrecorded` in its answer) sets nothing either, and with nothing left to revert the job is not undoable any more.'),
}));
export type ImportJobSummary = z.input<typeof ImportJobSummarySchema>;

/** List Import Jobs Response — newest first. */
export const ListImportJobsResponseSchema = lazySchema(() => z.object({
  jobs: z.array(ImportJobSummarySchema).describe('Import jobs, newest first'),
}));
export type ListImportJobsResponse = z.input<typeof ListImportJobsResponseSchema>;

/**
 * Undo Import Job Response — the outcome of a logical rollback: created records
 * deleted, updated records restored to their pre-import field values.
 *
 * The reversal writes are ordinary writes on the live app: for every caller but
 * the system principal they run under the object's hooks, record-change
 * triggers and `state_machine` rule, so a control can refuse a row. Each row
 * the undo did not revert is listed in `failures` and is not counted as
 * reverted; the job is stamped reverted only once every row is, and until then
 * it stays undoable for exactly the rows that remain.
 *
 * The undo runs in the background. A short one is answered with its outcome; one
 * that takes longer than a few seconds is answered with `running: true` and the
 * counts so far, and the caller polls the job's progress, whose `undo` says how
 * far it is and what it left. A second request while one runs starts nothing and
 * gets the same answer.
 */
export const UndoImportJobResponseSchema = lazySchema(() => z.object({
  success: z.boolean().describe('Whether every row was reverted. False when any row is listed in `failures` or `unrecorded` is set: the undo did not complete, or cannot tell, and the job is not stamped reverted. False as well while the undo runs (`running`).'),
  running: z.literal(true).optional().describe('Set when the undo is still running: the counts and `failures` are the ones so far. Poll the job\'s progress for the outcome, in its `undo` and `revertedAt`. Absent on an undo that has ended'),
  jobId: z.string().describe('Import job id'),
  object: z.string().describe('Target object name'),
  deleted: z.number().int().describe('Created records deleted'),
  restored: z.number().int().describe('Updated records restored to pre-import values'),
  failed: z.number().int().describe('Rows the undo did not revert: one per entry in `failures`'),
  failures: importUndoFailures().describe(
    'One entry per row the undo did not revert, in the order the undo tried them (deletes first). For every caller '
    + 'but the system principal the reversal writes run under the object\'s hooks, record-change triggers and '
    + '`state_machine` rule, so a row one of them refuses is listed here, as is a write that failed for any other '
    + 'reason. The job keeps these rows, each with its entry, in its undo log and stays undoable: undoing it again '
    + 'retries only them. Empty when every row was reverted.',
  ),
  unrecorded: importUndoUnrecorded().optional().describe(
    'Set when the worker of the job went away (`IMPORT_JOB_INTERRUPTED`, or a cancelled job) while it was changing '
    + 'existing records, or creating records under ids of its own file: the rows that were being written then. What '
    + 'they wrote may be missing from the undo log, so records they name may still hold the imported values, and some of '
    + 'these rows may have been reverted or never reached. Undoing again does not reach them.',
  ),
}));
export type UndoImportJobResponse = z.input<typeof UndoImportJobResponseSchema>;

// ==========================================
// 10. Import API Contracts (async jobs)
// ==========================================

/**
 * Import Job API Contract Registry — the async counterpart to the synchronous
 * `POST /api/v1/data/:object/import`. The wizard submits a large payload once,
 * then polls progress/results and lists history.
 */
export const ImportJobApiContracts = {
  createImportJob: {
    method: 'POST' as const,
    path: '/api/v1/data/:object/import/jobs',
    input: CreateImportJobRequestSchema,
    output: CreateImportJobResponseSchema,
  },
  getImportJobProgress: {
    method: 'GET' as const,
    path: '/api/v1/data/import/jobs/:jobId',
    input: z.object({ jobId: z.string() }),
    output: ImportJobProgressSchema,
  },
  getImportJobResults: {
    method: 'GET' as const,
    path: '/api/v1/data/import/jobs/:jobId/results',
    input: z.object({ jobId: z.string() }),
    output: ImportJobResultsSchema,
  },
  listImportJobs: {
    method: 'GET' as const,
    path: '/api/v1/data/import/jobs',
    input: ListImportJobsRequestSchema,
    output: ListImportJobsResponseSchema,
  },
  cancelImportJob: {
    method: 'POST' as const,
    path: '/api/v1/data/import/jobs/:jobId/cancel',
    input: z.object({ jobId: z.string() }),
    output: BaseResponseSchema,
  },
  undoImportJob: {
    method: 'POST' as const,
    path: '/api/v1/data/import/jobs/:jobId/undo',
    input: z.object({ jobId: z.string() }),
    output: UndoImportJobResponseSchema,
  },
};
