// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23050 slice 1] The data-action routes of `RestServer` — record clone, the
 * synchronous and asynchronous import doors, the import-job reads, undo and
 * cancel, and the streaming export — moved out of `rest-server.ts` whole.
 *
 * A MOVE, not a redesign. The function below is the body of
 * `RestServer#registerDataActionEndpoints` as it stood, re-indented one level
 * and otherwise unedited: the same routes, registered in the same order, by
 * the same handlers, answering the same bodies.
 *
 * ## How the moved body reaches the class — the shape every later slice repeats
 *
 * - The class keeps its private `registerDataActionEndpoints`, with its name,
 *   docblock and position unchanged: the published `dist/*.d.ts` lists all
 *   three. Its body is now one object literal and one call —
 *   `registerDataActionEndpoints.call(host, basePath)`.
 * - That literal is a {@link DataActionRouteHost}: EVERY class member the body
 *   reads, and no other. The body still says `this.…`, and `this` is the
 *   literal. No member of `RestServer` becomes public or protected, and no
 *   cast is involved: the class reads each private member inside its own body
 *   to build the literal, so `tsc` checks every entry against the member it
 *   forwards (and `noUnusedLocals` still sees a member that only this body
 *   reads as read).
 * - A METHOD is handed over as a closure that calls it on the server at call
 *   time (`(...a) => this.member(...a)`), never as a bound or copied
 *   function. A method replaced on the instance or its prototype after the
 *   routes are registered — a test double, a spy — is therefore still the one
 *   the body reaches, exactly as before the move.
 * - A FIELD is handed over by value when the literal is built. That equals the
 *   live read it replaces only because every field this body reads is either
 *   `readonly` (`cancelledImportJobs`) or read only while registration runs
 *   (`config`, `routeManager`). A field read at REQUEST time that can be
 *   reassigned would need a getter instead; a later slice checks that per
 *   field rather than inheriting this sentence.
 * - Module-level helpers stay in `rest-server.ts` and are imported from it.
 *   They are exported there for this module only; the package entry does not
 *   re-export them, so the published surface does not move. The one exception
 *   is the `ServerScopedDataRequest` type, which moved HERE instead: exporting
 *   a type alias from `rest-server.ts` was measured to change the published
 *   declaration file, where exporting a function or a constant does not.
 */

import type {
    FindDataRequest,
    CreateDataRequest,
    UpdateDataRequest,
    DeleteDataRequest,
    GetDataRequest,
} from '@objectstack/spec/api';
// [#20061] The DECLARED request schema the import-job list door parses its
// numeric parameters through — see `readDeclaredQueryNumber` in `rest-server.ts`.
import { ListImportJobsRequestSchema } from '@objectstack/spec/api';
// The async-import row ceiling has exactly one definition, in the spec, whose
// TSDoc is its public statement (commit a92b1793c). rest is the only enforcer, so it reads
// that export rather than re-declaring the literal beside a "mirrors spec" comment.
// The export door's ceiling is read the same way; the lists of the Console read it too.
import { EXPORT_MAX_ROWS, IMPORT_JOB_MAX_ROWS } from '@objectstack/spec/api';
import { isFilterAST, parseFilterAST } from '@objectstack/spec/data';
import { isFederatedObject, runImport, type ImportDocumentSummary, type ImportRunSummary, type RunImportOptions } from '@objectstack/core';
import {
    buildFieldMetaMap,
    referenceFieldNames,
    headerLabel,
    formatRowCells,
    formatRowForJson,
    cellFontColor,
    exportContentDisposition,
    withReferenceTitleFields,
    type ExportCellMeta,
} from './export-format.js';
import { readExportRequestBody, type ExportRequestRead } from './export-request-body.js';
import { importControlOptOutRefusal, prepareImportRequest, type PreparedImport } from './import-prepare.js';
import { admitDocumentImport, type PreparedImportDocuments } from './import-documents.js';
import {
    ImportJobWatch, ImportJobWriter, keepingCancel, IMPORT_JOB_INTERRUPTED, IMPORT_JOB_PROGRESS_EVERY,
    interruptedEnding, isUndoRunning, isUndoStarted, settleImportJob, versionOf,
} from './import-job-lifetime.js';
import { importJobStarter, isOwnImportJob, isReadRefusal } from './import-job-starter.js';
import { ImportUndoRun, IMPORT_UNDO_ANSWER_MS, type ImportUndoFailure } from './import-undo-run.js';
import { readTemplateMode, templateFieldDefs, templateText } from './import-template.js';
import { callerReads, judgeRelatedExport, planRelatedColumns, relatedColumnRefusal } from './export-related-columns.js';
import { refuseRepeatedQueryParams } from './query-multiplicity.js';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import { applyDroppedFieldsHeader, handleRouteError, logUnexpectedRouteError, mapDataError, nestedRefusalEnvelope } from './error-response.js';
// [#24348] The shared ADR-0112 nested envelope for the import doors' control
// opt-out refusal — the flat sibling-`code` dialect the doors' older answers
// use is ratcheted down by `check:route-envelope`.
import { answerVariesByLanguage, applyRetryAfter, LOCALIZED_ANSWER_VARY, noActiveOrganizationRefusal, resolveQueryReadLimits, resolveThrownHttpError, sendError as sendEnvelopeError, sendOk } from '@objectstack/types';
// [#26594] The read path's ONE no-row answer, for a row that left the caller's
// sight between the record read and the projection.
import { recordNotFoundError } from '@objectstack/core';
// [#27501] The data door's answer for a name no object is behind.
import { objectNotFoundError } from '@objectstack/core';
import { logError, logWarn } from './log.js';
import {
    DATA_EXPORT_PARAMS,
    IMPORT_JOB_OBJECT,
    IMPORT_JOB_UNDO_MAX_ROWS,
    UNDECLARED_WHOLE_NUMBER_PARAM,
    capImportResults,
    createXlsxStream,
    importJobToProgress,
    importJobToSummary,
    importJobUndoable,
    importUndoStillRunning,
    newImportJobId,
    parseUndoLog,
    readDeclaredQueryNumber,
    rowsToCsv,
    type RestServer,
} from './rest-server.js';
import { earnedWriteDespiteStaleSummary } from './stale-summary-answer.js';
// [ADR-0162 D9] The data family's lock doors live in their own module (this one is over 1,000 lines).
import { registerRecordLockEndpoints } from './record-lock-routes.js';
import { registerRecordHistoryEndpoints } from './record-history-routes.js';

// [#23050 slice 1] Moved here from `rest-server.ts`, verbatim, because this module is
// the first one outside that file to need it: exporting it from there changed the
// published `dist/*.d.ts`. The CRUD, form and batch doors still in `rest-server.ts`
// import it from here.
/**
 * [#15866] The DATA doors' sibling of {@link TransportScopedMetaRequest}, and
 * the reason it is a SECOND alias rather than a widening of the first: the data
 * routes layer on TWO server-side members, and only one of them is the meta
 * doors' transport key.
 *
 *   - `environmentId` — identical to the meta case and covered by the same
 *     ruling (2026-08-18, commit 2a29caa53): `resolveProtocol(environmentId)` picks the
 *     target kernel BEFORE the call, `@objectstack/metadata-protocol`'s data
 *     methods never read it off the request, and `protocol.zod.ts` records the
 *     exclusion schema-side. The doors still spread it (long-standing wire
 *     shape), so it is declared here rather than smuggled past the compiler.
 *   - `context` — the SERVER-DERIVED execution context from
 *     {@link RestServer.resolveExecCtx}. The implementation genuinely reads it
 *     (`findData`/`getData`/`createData`/`updateData`/`deleteData` all declare
 *     `context?: any` and forward it so the RBAC/RLS middleware can enforce),
 *     so unlike `environmentId` it IS consumed — but it still must not join the
 *     request schema, because that schema is the catalog's published
 *     `requestSchema` and a CALLER-supplied `context` is a privilege escalation:
 *     `metadata-protocol.findData` deletes any inbound `context` unconditionally
 *     for exactly that reason (`if (opCtx.context?.isSystem) return next()`
 *     skips the whole RLS/FLS/CRUD chain). Declared-here is what keeps it
 *     server-only AND compiled.
 *
 * ⛔ Never add a third member here to make a literal fit. A key a caller may
 * send belongs in the spec schema; a key the door invents belongs in neither.
 * What this buys is the guard #15866 was filed for: a field ADDED to
 * `DeleteDataRequestSchema` / `UpdateDataRequestSchema` (and their siblings)
 * as REQUIRED now reddens this file at build, naming the door that would
 * otherwise have gone on not sending it.
 *
 * ⚠️ Scope of the restored check, stated so it is not overread: these handlers
 * declare `req: any`, so every key sourced from `req` is `any` on the way in.
 * What the compiler regains here is the KEY SET — an undeclared member (TS2353)
 * and a missing required member (TS2739/TS2741) — not the value types of keys
 * read off the request bag.
 *
 * ⭐ [#16337] The one slot this alias could NOT cover is now covered too, and
 * the helper that covered for it is gone. #15866 left three server-built
 * `findData` literals — the import-job listing, the export chunk loop and the
 * public reference picker — speaking the UNDECLARED wire dialect (`$filter`,
 * `$top`, `$skip`, `$orderby`, `$expand`, `filters`, `select`, `sort`) and
 * routed them through a `wireDialectQuery` helper that cast the `query` member
 * to `FindDataRequest['query']`. All three now build the CANONICAL QueryAST
 * (`object`, `where`, `orderBy`, `limit`, `offset`, `fields`, `expand`), so the
 * `query` slot compiles against the declared contract like every other member
 * and the helper has been retired with this card.
 *
 * ⚠️ The rewrite is a spelling change ONLY, and that is measurable rather than
 * asserted: `@objectstack/metadata-protocol`'s `findData` folds every alias
 * spelling onto the canonical key by the spec's own table
 * (`RPC_QUERY_ALIAS_SLOTS`) and moves the value verbatim, so both dialects
 * reach `engine.find` as the same option bag. `rest-server-canonical-query-ast
 * .test.ts` drives the before/after pairs through the real normalizer and
 * asserts that equality, so a future edit that changes the option bag while
 * still compiling reddens there.
 *
 * ⛔ Server-built means server-built: the wire aliases stay accepted at the
 * HTTP door for CALLERS. Declaring them there is #16066's spec half and is not
 * this file's business.
 */
export type ServerScopedDataRequest<R> = R & { environmentId?: string; context?: unknown };

/** [#27489] A JSON object: what the clone door reads as a field map. Arrays and `null` are not. */
function isFieldMap(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** [#27489] The kind of a refused clone body or `overrides`, named without echoing the value. */
function describeNonFieldMap(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'an array';
    return `a ${typeof value}`;
}

/**
 * The `error` of an async import job that ended `failed` because every row
 * failed (maintainer ruling B, record 6509036166): the per-row reasons are the
 * job's `results`, which this sentence points the reader at.
 */
const IMPORT_JOB_EVERY_ROW_FAILED =
    'Every row of this import failed and nothing was imported; each row\'s reason is in the job\'s results.';

/** [#27500] The formats `GET /data/:object/export` serves, csv first as the default. */
const EXPORT_FORMATS = ['csv', 'json', 'xlsx'] as const;
type ExportFormatServed = typeof EXPORT_FORMATS[number];

/**
 * [#34163] The UTF-8 byte-order mark (U+FEFF, the bytes EF BB BF) a csv export
 * opens with. Spelled as an escape on purpose: the literal character is
 * invisible in review and in a diff.
 */
const UTF8_BOM = '\uFEFF';

/**
 * [#27500] The export's `?format=`: absent is csv, a served format is itself,
 * anything else (the empty value included) is `undefined`, which the route
 * refuses.
 */
function readExportFormat(raw: unknown): ExportFormatServed | undefined {
    if (raw === undefined) return 'csv';
    const value = String(raw).trim().toLowerCase();
    return (EXPORT_FORMATS as readonly string[]).includes(value) ? value as ExportFormatServed : undefined;
}

/**
 * [#24183] One export row as a json object carrying exactly `fields`, in that
 * order — the json arm's counterpart of the column list `formatRowCells` writes
 * for csv / xlsx. A name whose value the read did not return is left out, never
 * written as `null`: the read answered nothing for it, and inventing a value
 * would read as a stored null.
 */
function pickExportKeys(row: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (!row || typeof row !== 'object') return out;
    for (const f of fields) {
        // Own keys only: a name such as `constructor` must not pick up a
        // prototype member the row never carried.
        if (Object.prototype.hasOwnProperty.call(row, f) && row[f] !== undefined) out[f] = row[f];
    }
    return out;
}

/**
 * [#26594] The closed query-parameter set of
 * `GET {basePath}/data/:object/:id/field-access`: EMPTY. Measured from the
 * handler's reads — the object and the record are path parameters, and neither
 * the record read it makes (`getData`, called with no `select` / `expand`) nor
 * the projection reads `req.query` — so any name is refused with a located 400
 * rather than dropped.
 */
export const RECORD_FIELD_ACCESS_PARAMS: readonly string[] = [];

/**
 * The `RestServer` members {@link registerDataActionEndpoints} reads — every
 * one of them, and no other. Each is typed AS the class member (an indexed
 * access on the class), so a change to a member's signature on the class is a
 * change here too, and naming a member the class does not have is a compile
 * error. See the module header for why fields and methods are handed over
 * differently.
 */
export interface DataActionRouteHost {
    readonly config: RestServer['config'];
    readonly routeManager: RestServer['routeManager'];
    readonly cancelledImportJobs: RestServer['cancelledImportJobs'];
    readonly objectQLProvider: RestServer['objectQLProvider'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveProtocol: RestServer['resolveProtocol'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    enforceAuth: RestServer['enforceAuth'];
    enforceApiAccess: RestServer['enforceApiAccess'];
    enforceImportTemplateGates: RestServer['enforceImportTemplateGates'];
    enforceExportPermission: RestServer['enforceExportPermission'];
    exportDenial: RestServer['exportDenial'];
    translateMetaItem: RestServer['translateMetaItem'];
    resolveMessageTranslator: RestServer['resolveMessageTranslator'];
    resolveSecurityService: RestServer['resolveSecurityService'];
    resolveI18nService: RestServer['resolveI18nService'];
    resolveAuditService: RestServer['resolveAuditService'];
    extractLocale: RestServer['extractLocale'];
    answerImportTemplate: RestServer['answerImportTemplate'];
}

/**
 * [#24380] The write context an import UNDO's reversal writes run under — the
 * deletes of the records the job created and the restores of the fields it
 * updated.
 *
 * Those writes are ordinary data changes on a live app, so they run under the
 * object's declared controls: its metadata-bound hooks (an approval gate, a
 * closed-record freeze), its record-change triggers and its `state_machine`
 * rule. Only the system principal, `ExecutionContext.isSystem === true` (an
 * in-process caller such as a migration job), takes them off, with
 * `skipAutomations` and `skipStateMachine`: the predicate the import doors ask
 * before they honour a control opt-out (`importControlOptOutRefusal`,
 * `import-prepare.ts`), and the same rule — only the system principal may take
 * an app's declared controls off a write; the undo door is not an exception.
 * An HTTP request is assembled with `isSystem: false`, so every signed-in
 * caller, administrators included, undoes under the controls. ⛔ No
 * permission, capability or administrator standing is read here.
 *
 * A historical job (`treat_as_historical`) keeps `preserveAudit` for every
 * caller, mirroring the import's own write context (#3549): restoring the
 * captured snapshot re-writes its `updated_at` / `updated_by` and business
 * `readonly` values verbatim instead of stamping or stripping them.
 */
function importUndoWriteContext(context: unknown, job: { treat_as_historical?: unknown }): Record<string, unknown> {
    const systemPrincipal = (context as { isSystem?: unknown } | null | undefined)?.isSystem === true;
    return {
        ...((context ?? {}) as Record<string, unknown>),
        ...(systemPrincipal ? { skipAutomations: true, skipStateMachine: true } : {}),
        ...(job.treat_as_historical ? { preserveAudit: true } : {}),
    };
}

/**
 * [#24380] A reversal write that threw, as the undo reports it per row. The
 * classification is the one `PATCH` / `DELETE /data/:object/:id` answer the
 * same thrown error with ({@link mapDataError}, which withholds a fault's
 * driver text), so a refusal by the object's hook, state machine or record
 * lock reads in the words the app wrote for it. The code is read off that
 * classification as the nested ADR-0112 envelope reads it
 * ({@link nestedRefusalEnvelope}): an undeclared hook refusal carries none,
 * and the catalog's floor for its status fills it. A fault that is not a
 * refusal is logged once here, as those doors log it.
 */
function importUndoFailure(id: string, action: ImportUndoFailure['action'], error: unknown, objectName: string): ImportUndoFailure {
    const mapped = mapDataError(error, objectName);
    logUnexpectedRouteError(error, mapped);
    const answer = nestedRefusalEnvelope(mapped);
    return { id, action, code: answer.code, error: answer.message };
}

/**
 * [#27501, #27728] Refuse an import for an object nothing is behind, with the
 * data door's own answer for that name: `objectNotFoundError`
 * (`@objectstack/core`), the one factory the protocol's existence gate and the
 * engine's verbs throw, classified by the same `handleRouteError` — 404
 * `OBJECT_NOT_FOUND`, the same envelope `POST /data/OBJ` answers. Both import
 * doors ask it, the synchronous one (`POST /data/OBJ/import`) and the job door
 * (`POST /data/OBJ/import/jobs`), right after the exposure gate and before the
 * body is parsed, so a refused request writes no row and no job.
 *
 * The object is read by name as the exposure gate reads it (the execution face
 * where the protocol has one, else `getMetaItem`). [#27729] Whatever item that
 * read serves counts, under whichever name it carries: the by-name read
 * resolves a legacy `ns__short` object from its short name exactly as the data
 * door's `registry.getObject` does, so this answer is the data door's for every
 * name. A read the protocol refuses `OBJECT_PACKAGE_DISABLED` (its by-name
 * read's answer for an object of a disabled package, and the data door's code
 * for it too) propagates as thrown. Any other thrown read fails OPEN and logs,
 * as the exposure gate's same read does (`loadObjectItem`, #3545): it is no
 * answer about existence, and each row's data call still gives the data door's
 * own. A protocol with no by-name read cannot answer, and is not asked.
 */
async function assertImportObjectExists(p: any, objectName: string, environmentId: string | undefined): Promise<void> {
    const byName = typeof p.getMetaItemForExecution === 'function'
        ? p.getMetaItemForExecution
        : typeof p.getMetaItem === 'function' ? p.getMetaItem : undefined;
    if (!byName) return;
    let envelope: any;
    try {
        envelope = await byName.call(p, { type: 'object', name: objectName, ...(environmentId ? { environmentId } : {}) });
    } catch (err) {
        if ((err as { code?: unknown } | null)?.code === 'OBJECT_PACKAGE_DISABLED') throw err;
        logWarn('[REST] import: object metadata read failed — not refused up front '
            + '(each row\'s data call still answers for the object)', (err as Error)?.message ?? err);
        return;
    }
    const item = envelope?.item;
    if (item !== null && typeof item === 'object') return;
    throw objectNotFoundError(objectName);
}

/** Run one import: what the two routes hand in beside the parsed request. */
type ImportRun = (options: Omit<RunImportOptions, keyof PreparedImport>) => Promise<ImportRunSummary | ImportDocumentSummary>;

/** How this request is run, row by row or document by document (#44963); `undefined` once a refusal was sent. */
async function importRunOf(
    host: DataActionRouteHost, request: Parameters<typeof admitDocumentImport>[0], prepared: PreparedImport & { documents?: PreparedImportDocuments },
): Promise<ImportRun | undefined> {
    const { documents, ...rows } = prepared;
    if (!documents) return (options) => runImport({ ...rows, ...options });
    return admitDocumentImport.call(host, request, { ...rows, documents }) as Promise<ImportRun | undefined>;
}

/** The counts of documents and lines, present only where the mapping brings both. */
const documentCounts = (summary: ImportRunSummary | ImportDocumentSummary): Partial<Pick<ImportDocumentSummary, 'documents' | 'lines'>> =>
    ('documents' in summary ? { documents: summary.documents, lines: summary.lines } : {});

/**
 * [#30955] The export door's half of the ledger's `export` row: the event this
 * door hands the `audit` slot's `recordDataExport` (plugin-audit's
 * `data-export-audit.ts`, which owns the row and declares the same shape).
 * Declared here structurally, so neither package depends on the other — the
 * action doors' `action-invocation-audit.ts` in `@objectstack/runtime` reaches
 * the same slot the same way.
 *
 * One event per export that cleared every gate and began reading, whether the
 * stream completed or failed; a refused request is no export and hands none.
 * `readQuery` is the query AS READ: the writer reduces it to field names and
 * operators before anything reaches the ledger, and records only that a search
 * term applied, never the term. It is not spelled `query` on purpose: it is no
 * query handed to the engine, and `rest-server-canonical-query-ast.test.ts`
 * censuses every `query:` line in this file as a server-built QueryAST slot.
 */
interface DataExportAuditEvent {
    context: unknown;
    objectName: string;
    format: string;
    rowCount: number;
    limit: number;
    requestedLimit: number;
    limitCap: number;
    truncated: boolean;
    readQuery: { filter?: unknown; search?: string; searchFields?: string[] };
    outcome: 'succeeded' | 'failed';
    status?: number;
    errorCode?: string;
}

/** The `audit` slot member this door calls — declared locally, structurally. */
interface DataExportAuditSurface {
    recordDataExport(event: DataExportAuditEvent): Promise<void>;
}

/** What the last `findData` of an export said about the rows past its page. */
interface ExportPageMarkers {
    hasMore?: unknown;
    total?: unknown;
    /** `hasMore` speaks of the list the rows are read from, not of a page. */
    listed?: boolean;
}

/**
 * [#45725] The most bytes one exported file holds. The HTTP adapter hands a file
 * over when it is complete, so until then it waits in the server's memory, and a
 * number of rows does not bound it: a million rows of thirty columns are 3 GB.
 */
const EXPORT_MAX_BYTES = 150_000_000;

/** [#45725] The most ids one read names, the engine's own bound (`REFERENCE_PROBE_BATCH`): SQL Server takes 2,100. */
const EXPORT_ID_BATCH = 500;

const exportTooLarge = () => Object.assign(
    new Error(`The exported file would be larger than ${EXPORT_MAX_BYTES / 1_000_000} MB, so no file was made. `
        + 'Ask for fewer rows with "filter" or "limit", or for fewer columns with "fields".'),
    { status: 413, code: 'PAYLOAD_TOO_LARGE' },
);

/**
 * The records of a `findData` answer, `{ object, records, total, hasMore }`.
 * The legacy `data` / `rows` aliases and a bare array are accepted, so test
 * doubles and alternate protocols keep working.
 */
function recordsOf(result: any): any[] {
    for (const rows of [result?.records, result?.data, result?.rows, result]) if (Array.isArray(rows)) return rows;
    return [];
}

/**
 * [#30955] Whether rows that matched are missing from the file: it stopped at
 * its row limit and the last read did not say the result set ended there.
 * A file that ran out before its limit is complete. At the limit, the read's
 * own page markers decide — `hasMore` first, then `total` — and a read that
 * answers neither (a protocol with no page metadata) cannot rule more rows out,
 * so the file reads as truncated rather than as complete.
 *
 * [#45725] A list that was cut leaves rows out also of a file below the limit: a
 * record deleted since it was listed makes the file one row shorter.
 */
function exportTruncatedAtLimit(rowCount: number, limit: number, lastPage: ExportPageMarkers | undefined): boolean {
    if (rowCount < limit && !(lastPage?.listed && lastPage.hasMore === true)) return false;
    if (lastPage?.hasMore === true) return true;
    if (lastPage?.hasMore === false) return false;
    if (typeof lastPage?.total === 'number') return lastPage.total > rowCount;
    return true;
}

/**
 * [#30955] Hand one export to the `audit` slot. Never throws and never changes
 * the door's answer — it runs after the response is complete, and the writer
 * reports its own lost rows (`plugin-audit`). A host with no audit plugin has
 * no ledger at all, so the call is skipped silently, as every other ledger row
 * is on such a host.
 */
async function recordDataExport(
    host: Pick<DataActionRouteHost, 'resolveAuditService'>,
    environmentId: string | undefined,
    req: unknown,
    event: DataExportAuditEvent,
): Promise<void> {
    let sink: Partial<DataExportAuditSurface> | undefined;
    try {
        sink = (await host.resolveAuditService(environmentId, req)) as Partial<DataExportAuditSurface> | undefined;
    } catch {
        return; // no audit slot on this kernel: no ledger to write to
    }
    if (!sink || typeof sink.recordDataExport !== 'function') return;
    try {
        await sink.recordDataExport(event);
    } catch {
        // The writer never throws by contract; a host's own sink that does
        // must not turn a served export into a failed request.
    }
}

/**
 * Register object-specific action endpoints that don't fit the generic CRUD
 * shape — `RestServer#registerDataActionEndpoints`' body, called by that method
 * with the server as `this`. The method's own docblock, which the published
 * declaration carries, describes the routes.
 */
export function registerDataActionEndpoints(this: DataActionRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');
    const { crud } = this.config;
    const dataPath = `${basePath}${crud.dataPrefix}`;

    // POST /data/:object/:id/clone — duplicate a record (gated by the
    // object's `enable.clone` capability, default on). Optional JSON body
    // `{ overrides?: {...} }` (or a bare field map) is applied on top of
    // the copied values, e.g. to set a new name or clear a unique field.
    // Any other `overrides` (or bare body), or `overrides` beside other
    // top-level keys, is a 400.
    // Distinct path segment (`/clone`) keeps it clear of the greedy
    // `/data/:object/:id` matchers.
    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/:object/:id/clone`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'create', context)) return;
                const cloneData = (p as any).cloneData;
                if (typeof cloneData !== 'function') {
                    res.status(501).json({ code: 'NOT_IMPLEMENTED', error: 'Clone not supported by this protocol' });
                    return;
                }
                const body = req.body ?? {};
                // Accept both `{ overrides: {...} }` and a bare field map so
                // callers can POST overrides directly without nesting.
                const nested = isFieldMap(body) && 'overrides' in body;
                const overrides = nested ? body.overrides : body;
                // [#27669] Refused, not dropped: `overrides` beside other
                // top-level keys used to clone with `overrides` alone and
                // answer `201`, the other keys silently ignored. A record
                // with a real field named `overrides` sets it through the
                // nested shape.
                if (nested) {
                    const strays = Object.keys(body).filter((key) => key !== 'overrides');
                    if (strays.length > 0) {
                        sendEnvelopeError(res, 400, 'VALIDATION_ERROR',
                            `The clone body carries "overrides" beside other keys (${strays.map((key) => `"${key}"`).join(', ')}). `
                            + 'Send either { "overrides": {...} } or a bare field map, not both. '
                            + 'To set a field named "overrides", nest it: { "overrides": { "overrides": ... } }.');
                        return;
                    }
                }
                // [#27489] Refused, not dropped: a non-object `overrides`
                // (`"x"`, `1`, `true`, `null`) used to be skipped and answer
                // `201` with a plain copy, and an array passed the `typeof`
                // test and reached `cloneData`, which merged it index-wise.
                // Refused here, at the door, before `cloneData` is called. An
                // absent body or member is still a plain copy; `null` is a
                // value the caller wrote, so it is refused rather than read as
                // absent.
                if (overrides !== undefined && !isFieldMap(overrides)) {
                    const got = describeNonFieldMap(overrides);
                    sendEnvelopeError(res, 400, 'VALIDATION_ERROR', nested
                        ? `The clone body's "overrides" must be an object of field values, got ${got}. `
                            + 'Omit it for a plain copy.'
                        : `The clone body must be an object, { "overrides": {...} } or a bare field map, got ${got}. `
                            + 'Send no body for a plain copy.');
                    return;
                }
                const result = await cloneData.call(p, {
                    object: req.params.object,
                    id: req.params.id,
                    ...(overrides !== undefined ? { overrides } : {}),
                    ...(environmentId ? { environmentId } : {}),
                    ...(context ? { context } : {}),
                });
                // [#3431] The strips in the header too, as single create sends them.
                applyDroppedFieldsHeader(res, result);
                res.status(201).json(result);
            } catch (error: any) {
                // Clone's domain errors (CLONE_DISABLED/RECORD_NOT_FOUND)
                // carry an explicit `.status`; `handleRouteError` resolves
                // that passthrough itself and logs only genuine faults.
                // [#28782] A copy stored under a failing roll-up: the answer it earned, 201,
                // with the header the success path sets.
                const earned = earnedWriteDespiteStaleSummary(error, res, req.params?.object);
                if (earned) { res.status(201).json(earned); return; }
                handleRouteError(res, error, req.params?.object);
            }
        },
        metadata: {
            summary: 'Clone a record (gated by enable.clone)',
            tags: ['data', 'clone'],
        },
    });

    // [ADR-0162 D9] GET /data/:object/:id/lock and POST /data/:object/locks —
    // the one lock read the data layer owns (`record-lock-routes.ts`).
    registerRecordLockEndpoints.call(this, basePath);

    // [#48394] GET /data/:object/:id/history — one record's changes, from the
    // audit ledger, as a reader of the record may see them (`record-history-routes.ts`).
    registerRecordHistoryEndpoints.call(this, basePath);

    // GET /data/:object/:id/field-access — the field projection of ONE record
    // (`GetRecordFieldAccessResponseSchema`): the fields the caller may read,
    // and the fields it may write on this stored row as the write gate judges
    // an update of it. The answer a record's edit form reads, so a field
    // permission whose `when` names only some rows disables the field only on
    // those rows. `/auth/me/permissions` holds no row and stays as it is.
    //
    // Never wider than the read path: the record is read first exactly as
    // `GET /data/:object/:id` reads it (`getData`, same gates, same mapped
    // refusals), so a row that is absent or that the caller cannot read
    // answers that route's 404, and no projection discloses its existence.
    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/:object/:id/field-access`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await this.enforceApiAccess(req, res, p, environmentId, 'get', context)) return;
                // Closed and empty: the record is the path, and nothing else is read.
                if (refuseUnknownQueryParams(req, res, RECORD_FIELD_ACCESS_PARAMS)) return;
                const object = String(req.params.object);
                const id = String(req.params.id);
                // The read path's own answer for this row, refusals included.
                await p.getData({
                    object,
                    id,
                    ...(environmentId ? { environmentId } : {}),
                    ...(context ? { context } : {}),
                } satisfies ServerScopedDataRequest<GetDataRequest>);
                const security = await this.resolveSecurityService(environmentId, req);
                if (typeof security?.getRecordFieldAccess !== 'function') {
                    sendEnvelopeError(
                        res, 501, 'NOT_IMPLEMENTED',
                        'The record field projection is not available on this deployment (no security service with '
                            + 'getRecordFieldAccess); read the row-less one at /auth/me/permissions instead.',
                    );
                    return;
                }
                const access = await security.getRecordFieldAccess(object, id, context);
                // The row went away (or out of the caller's sight) after the
                // read above: the read path's own no-row answer.
                if (access === null) throw recordNotFoundError(object, id, context);
                if (access === undefined) {
                    sendEnvelopeError(
                        res, 501, 'NOT_IMPLEMENTED',
                        `The record field projection has no answer for '${object}' (its schema could not be resolved).`,
                    );
                    return;
                }
                sendOk(res, access);
            } catch (error: any) {
                const mapped = mapDataError(error, req.params?.object);
                logUnexpectedRouteError(error, mapped);
                // [#38507] The no-row answer is `recordNotFoundError`'s localized
                // `404 RECORD_NOT_FOUND`, a status a cache stores by default:
                // say it varies by `Accept-Language`, as the `/data` by-id read
                // does (`answerVariesByLanguage`, `@objectstack/types`).
                if (answerVariesByLanguage(mapped.body)) res.header('Vary', [LOCALIZED_ANSWER_VARY]);
                applyRetryAfter(res, mapped.body);
                res.status(mapped.status).json(mapped.body);
            }
        },
        metadata: {
            summary: 'Field projection of one record: readable fields, and the fields the write gate admits on this row',
            tags: ['data', 'security'],
        },
    });

    // POST /data/:object/import  — bulk CSV/JSON ingestion (M10.9)
    //
    // Body shapes:
    //   { format: 'csv', csv: '...header,row,...', dryRun?: boolean, mapping?: {<csvCol>:<field>} }
    //   { format: 'json', rows: [...], dryRun?: boolean }
    //
    // Returns per-row outcome so a UI can present an import report.
    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/:object/import`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const objectName = String(req.params.object || '');
                if (!objectName) {
                    res.status(400).json({ code: 'INVALID_REQUEST', error: 'object is required' });
                    return;
                }
                if (await this.enforceApiAccess(req, res, p, environmentId, 'import', context)) return;

                // [#27728] The object must exist before any row is read. The
                // exposure gate above passes an unknown object through by design
                // (#3770), and the data door's existence refusal used to fire only
                // inside each row's write, so a misspelled name answered 200 with
                // every row refused. Refused here, with the data door's answer.
                await assertImportObjectExists(p, objectName, environmentId);

                const body = req.body ?? {};

                // [#24348] Who may take the object's declared controls off this
                // import (`runAutomations: false`, `treatAsHistorical: true`):
                // the system principal only. Asked after the object-exposure
                // gate (a hidden object keeps its 404) and before the body is
                // parsed, so a refused request writes no row — dry run included.
                const optOutRefusal = importControlOptOutRefusal(body, context);
                if (optOutRefusal) {
                    sendEnvelopeError(res, optOutRefusal.status, optOutRefusal.code, optOutRefusal.message, {
                        details: { object: objectName, refused: optOutRefusal.refused },
                    });
                    return;
                }

                // Parse + validate the payload (shared with the async job route).
                // The synchronous path caps at 5k rows; larger files must use the
                // async import-job endpoint.
                const prep = await prepareImportRequest(body, {
                    p, objectName, environmentId, maxRows: 5000,
                    // Accept locale-translated option labels (what the localized
                    // export / import template contain) as select-cell synonyms.
                    localizeSchema: (schema: any) => this.translateMetaItem(req, 'object', environmentId, schema),
                });
                if (!prep.ok) {
                    if (prep.status === 413) prep.error += ' Use an async import job for larger files.';
                    res.status(prep.status).json({ code: prep.code, error: prep.error });
                    return;
                }
                const { rows, writeMode, dryRun } = prep.prepared;

                // [#3391] Import gate — stage 2 (precise). Stage 1 above is a
                // coarse `create ∨ update` check that 405s fully-closed objects
                // BEFORE the (potentially large) CSV parse. Now that the write
                // mode is known, re-gate precisely: insert→create, update→update,
                // upsert→create∧update. Catches e.g. an object that grants only
                // `create` receiving an update-mode import.
                if (await this.enforceApiAccess(req, res, p, environmentId, 'import', context, { writeMode })) return;

                // Delegate the per-row coercion + upsert loop to the shared
                // runner (also used by the async import-job worker).
                const run = await importRunOf(this, { req, res, p, environmentId, context }, prep.prepared);
                if (!run) return;
                const summary = await run({
                    p, objectName, environmentId, context,
                    // #3957 — lets the row report resolve a deployment's
                    // `validation.field.*` message overrides.
                    translate: await this.resolveMessageTranslator(environmentId, req),
                });

                // [#3431] A commit's row strips (`results[i].droppedFields`) in
                // the header too, as their union. A dry run writes nothing, so
                // it is no write answer and sends none; its rows still preview
                // the strip in the body.
                if (!dryRun) applyDroppedFieldsHeader(res, undefined, summary.results);
                res.json({
                    object: objectName,
                    dryRun,
                    writeMode,
                    total: rows.length,
                    ok: summary.ok,
                    errors: summary.errors,
                    created: summary.created,
                    updated: summary.updated,
                    skipped: summary.skipped,
                    ...documentCounts(summary),
                    results: summary.results,
                });
            } catch (error: any) {
                handleRouteError(res, error, String(req.params?.object || ''));
            }
        },
        metadata: {
            summary: 'Bulk-import rows into an object (CSV or JSON, with optional dry-run)',
            tags: ['data', 'import'],
        },
    });

    // ── Asynchronous import jobs (P1) ──────────────────────────────────
    //
    // For files too large for the synchronous route (up to 50k rows), the
    // client POSTs the whole payload once; the server persists a
    // `sys_import_job`, responds immediately with a jobId, then processes
    // the batch in the background — updating progress on the job row as it
    // streams. Callers poll progress/results and list history. These routes
    // are registered inside registerDataActionEndpoints (before the greedy
    // CRUD `:object/:id`), so the literal `import/jobs` segments win.

    // Shared loader: fetch one job row by id. Used by the read routes, the
    // cancel route, and the background worker's durable cancellation checks.
    const jobRowsOf = (r: any): any[] => Array.isArray(r?.records) ? r.records
        : Array.isArray(r?.data) ? r.data
            : Array.isArray(r?.rows) ? r.rows
                : Array.isArray(r) ? r : [];
    const loadImportJob = async (p: any, jobId: string, environmentId?: string, context?: any): Promise<any | undefined> => {
        // [#47112] The caller's own job first, read as the system: see
        // `import-job-starter.ts`. Any other job is read as the caller, below.
        const starter = importJobStarter(context);
        if (starter !== undefined) {
            const ownJobRequest: ServerScopedDataRequest<FindDataRequest> = {
                object: IMPORT_JOB_OBJECT,
                query: { object: IMPORT_JOB_OBJECT, where: { id: jobId, created_by: starter }, limit: 1 },
                ...(environmentId ? { environmentId } : {}),
                context: { ...(context as any), isSystem: true },
            };
            const own = jobRowsOf(await p.findData(ownJobRequest))[0];
            if (isOwnImportJob(own, context)) return own;
        }
        // [#16337] The FOURTH server-built `findData` literal in this file,
        // and the one the card's three did not name — because nothing could
        // see it: `p` is `any`, so this call was type-checked by nothing at
        // all and its `$filter` / `$top` wire spellings cost no diagnostic.
        // Annotating the literal is what puts it back under the same
        // compiler check as its three siblings; canonicalising it is the
        // same mechanical rewrite (`$filter`→`where`, `$top`→`limit`).
        const jobLoadRequest: ServerScopedDataRequest<FindDataRequest> = {
            object: IMPORT_JOB_OBJECT,
            query: { object: IMPORT_JOB_OBJECT, where: { id: jobId }, limit: 1 },
            ...(environmentId ? { environmentId } : {}),
            ...(context ? { context } : {}),
        };
        return jobRowsOf(await p.findData(jobLoadRequest))[0];
    };

    // [#44861] What the import-job routes read: the row, ended first when its
    // worker is gone (`settleImportJob`). ⛔ Not the worker's own re-reads: those
    // ask whether somebody else ended the job, and end nothing.
    const jobWatch = new ImportJobWatch();
    const updateJobAt = (p: any, jobId: string, data: any, expectedVersion: string, environmentId?: string, context?: any): Promise<unknown> => {
        const jobEndRequest: ServerScopedDataRequest<UpdateDataRequest> = {
            object: IMPORT_JOB_OBJECT, id: jobId, data, expectedVersion,
            context: { ...(context as any), isSystem: true }, // [ADR-0103] engine-owned
            ...(environmentId ? { environmentId } : {}),
        };
        return p.updateData(jobEndRequest);
    };
    const settleJob = (row: any, p: any, environmentId?: string, context?: any): Promise<any> => settleImportJob(row, {
        load: (jobId) => loadImportJob(p, jobId, environmentId, context),
        update: (jobId, data, expectedVersion) => updateJobAt(p, jobId, data, expectedVersion, environmentId, context),
    }, jobWatch);
    const readImportJob = async (p: any, jobId: string, environmentId?: string, context?: any): Promise<any | undefined> => {
        const row = await loadImportJob(p, jobId, environmentId, context);
        return row ? settleJob(row, p, environmentId, context) : undefined;
    };

    // POST /data/:object/import/jobs — create an async import job.
    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/:object/import/jobs`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const objectName = String(req.params.object || '');
                if (!objectName) {
                    res.status(400).json({ code: 'INVALID_REQUEST', error: 'object is required' });
                    return;
                }
                if (await this.enforceApiAccess(req, res, p, environmentId, 'import', context)) return;

                // [#27501] The object must exist before a job does. The exposure
                // gate above passes an unknown object through by design (#3770),
                // and the data door's existence refusal only fires inside the
                // per-row writes — AFTER the 201 and the persisted job, so the
                // job read `succeeded` with every row refused. Refused here, up
                // front, before the body is parsed and before any job row exists.
                await assertImportObjectExists(p, objectName, environmentId);

                // [#24348] The synchronous door's control opt-out gate, asked at
                // the same point: before the body is parsed and before a job row
                // exists, so a refused request creates no job and writes no row.
                const optOutRefusal = importControlOptOutRefusal(req.body ?? {}, context);
                if (optOutRefusal) {
                    sendEnvelopeError(res, optOutRefusal.status, optOutRefusal.code, optOutRefusal.message, {
                        details: { object: objectName, refused: optOutRefusal.refused },
                    });
                    return;
                }

                const prep = await prepareImportRequest(req.body ?? {}, {
                    p, objectName, environmentId, maxRows: IMPORT_JOB_MAX_ROWS,
                    // Same round-trip i18n synonyms as the synchronous route.
                    localizeSchema: (schema: any) => this.translateMetaItem(req, 'object', environmentId, schema),
                });
                if (!prep.ok) {
                    if (prep.status === 413) prep.error += ` This is the async import ceiling; split the file into batches of ${IMPORT_JOB_MAX_ROWS}.`;
                    res.status(prep.status).json({ code: prep.code, error: prep.error });
                    return;
                }
                const prepared = prep.prepared;

                // [#3391] Import gate — stage 2 (precise), see the synchronous
                // route: now that writeMode is resolved, re-gate precisely
                // (insert→create, update→update, upsert→create∧update).
                if (await this.enforceApiAccess(req, res, p, environmentId, 'import', context, { writeMode: prepared.writeMode })) return;

                const run = await importRunOf(this, { req, res, p, environmentId, context }, prepared);
                if (!run) return;

                const jobId = newImportJobId();
                const createdAt = new Date().toISOString();
                const createdBy = String((context as any)?.userId ?? (context as any)?.user?.id ?? '') || undefined;
                const jobRow: Record<string, any> = {
                    id: jobId,
                    object_name: objectName,
                    status: 'pending',
                    total_rows: prepared.rows.length,
                    processed_rows: 0,
                    created_count: 0,
                    updated_count: 0,
                    skipped_count: 0,
                    error_count: 0,
                    write_mode: prepared.writeMode,
                    dry_run: prepared.dryRun,
                    run_automations: prepared.runAutomations,
                    treat_as_historical: prepared.treatAsHistorical,
                    created_at: createdAt,
                    ...(createdBy ? { created_by: createdBy } : {}),
                };

                // Resolved NOW, while the request is still alive: the worker
                // below runs after the 201 response, when `req` (and its
                // headers) are no longer safe to read (#3957).
                const messageTranslator = await this.resolveMessageTranslator(environmentId, req);

                try {
                    // [ADR-0103] sys_import_job rows are engine-owned — the import
                    // worker owns their lifecycle, and the object is locked to
                    // ['get','list']. Persist system-elevated so the engine-owned
                    // write guard admits it; attribution is preserved because
                    // `created_by` is stamped explicitly on the row above.
                    const jobCreateRequest: ServerScopedDataRequest<CreateDataRequest> = { object: IMPORT_JOB_OBJECT, data: jobRow, context: { ...(context as any), isSystem: true }, ...(environmentId ? { environmentId } : {}) };
                    await p.createData(jobCreateRequest);
                } catch (err: any) {
                    // [#46591] The session has no organization for the job to land in:
                    // the record door's answer, not a fault. Anything else stays a 500.
                    const refusal = noActiveOrganizationRefusal(err);
                    if (refusal) {
                        handleRouteError(res, refusal, IMPORT_JOB_OBJECT);
                        return;
                    }
                    logError('[REST] Failed to persist import job:', err);
                    res.status(500).json({ code: 'IMPORT_JOB_CREATE_FAILED', error: 'Could not create import job' });
                    return;
                }

                // Respond immediately; process in the background.
                res.status(201).json({ jobId, object: objectName, status: 'pending', total: prepared.rows.length, createdAt });

                // Background worker. Fire-and-forget: it owns its own error
                // handling and persists terminal state to the job row.
                // It reads its own row as the system: the caller may lack the right to read the job.
                const ownJob = () => loadImportJob(p, jobId, environmentId, { ...(context as any), isSystem: true });
                let cancelledBeforeStart = false;
                const writeJob = async (data: Record<string, any>, again: boolean): Promise<boolean> => {
                    try {
                        // The first `running`, and a status that is written again, meet the row
                        // as it is now: a cancel another server stored in the meantime stands.
                        const row = data.status === 'running' || (again && data.status !== undefined) ? await ownJob() : undefined;
                        if (again && data.status !== undefined && !row) return false;
                        if (data.status === 'running' && row?.status === 'cancelled') {
                            cancelledBeforeStart = true;
                            return true;
                        }
                        if (row) {
                            // The first try was stored after all, and an undo has run since: the row is its own.
                            if (isUndoStarted(row)) return true;
                            await updateJobAt(p, jobId, keepingCancel(row, data), versionOf(row), environmentId, context);
                            return true;
                        }
                        // [ADR-0103] engine-owned
                        const jobPatchRequest: ServerScopedDataRequest<UpdateDataRequest> = { object: IMPORT_JOB_OBJECT, id: jobId, data, context: { ...(context as any), isSystem: true }, ...(environmentId ? { environmentId } : {}) };
                        await p.updateData(jobPatchRequest);
                        return true;
                    } catch (err) {
                        logError('[REST] import job progress write failed:', err);
                        return false;
                    }
                };
                // Record undo instructions for small non-dry-run jobs so the
                // import can be logically rolled back later.
                const captureUndo = !prepared.dryRun && prepared.rows.length <= IMPORT_JOB_UNDO_MAX_ROWS;
                // [#44861] Every write below goes through the writer: it carries
                // the undo log so far, and its timer keeps the row moving while
                // the worker lives, so a reader can tell when it is gone.
                const job = new ImportJobWriter(writeJob, captureUndo);
                const patch = (data: Record<string, any>) => job.patch(data);
                // The worker's last write. A worker that lost its lease no longer
                // owns the row: it writes at the version it reads, and not at all
                // once an undo has run.
                const finish = async (data: Record<string, any>): Promise<void> => {
                    if (await patch(data)) return;
                    try {
                        const row = await ownJob();
                        if (!row || isUndoStarted(row)) return;
                        await updateJobAt(p, jobId, { ...keepingCancel(row, data), ...job.storedUndoLog() }, versionOf(row), environmentId, context);
                    } catch (err) {
                        logError('[REST] import job last write failed:', err);
                    }
                };
                void (async () => {
                    // Cancelled while still pending? Don't start (and don't let
                    // the 'running' patch overwrite the durable 'cancelled').
                    if (!this.cancelledImportJobs.has(jobId)) await patch({ status: 'running', started_at: new Date().toISOString() });
                    if (cancelledBeforeStart || this.cancelledImportJobs.has(jobId)) {
                        this.cancelledImportJobs.delete(jobId);
                        await patch({ status: 'cancelled', completed_at: new Date().toISOString() });
                        return;
                    }
                    job.start();
                    try {
                        const summary = await run({
                            p, objectName, environmentId, context,
                            translate: messageTranslator,
                            captureUndo,
                            undoLog: job.undoLog,
                            onBeforeCreate: async (ids, unnamed) => { await job.announceCreates(ids, unnamed); },
                            shouldStop: () => job.lost,
                            progressEvery: IMPORT_JOB_PROGRESS_EVERY,
                            onProgress: async (pr) => {
                                job.confirmCreates();
                                await patch({
                                    processed_rows: pr.processed,
                                    created_count: pr.created,
                                    updated_count: pr.updated,
                                    skipped_count: pr.skipped,
                                    error_count: pr.errors,
                                });
                            },
                            shouldCancel: async () => {
                                if (this.cancelledImportJobs.has(jobId)) return true;
                                // Durable fallback: the cancel route also writes
                                // status='cancelled' to the job row, so a cancel
                                // accepted by another process (or after a restart
                                // dropped the in-memory flag) still stops the worker.
                                // [#44861] So does any other ending: a reader that
                                // saw this row stand still too long ended the job.
                                try {
                                    const row = await ownJob();
                                    return !!row && !['pending', 'running'].includes(String(row.status ?? ''));
                                } catch { return false; }
                            },
                        });
                        job.confirmCreates();
                        // A cancel that lands after the last checkpoint must still
                        // win the terminal state: the cancel route already marked
                        // the durable row 'cancelled', and a late 'succeeded' here
                        // would silently overwrite it (framework#2824). Counts stay
                        // truthful either way — they reflect what was written.
                        // [#44861] `interrupted`: a reader ended this job while the worker
                        // was silent, or the worker stopped because it could no longer
                        // write its row. Stopped early, the job is `failed` with that
                        // reason; with every row done, the reason is untrue and goes.
                        let cancelledByCaller = this.cancelledImportJobs.has(jobId);
                        let interrupted = job.lost;
                        if (!cancelledByCaller) {
                            try {
                                const row = await ownJob();
                                cancelledByCaller = String(row?.status ?? '') === 'cancelled';
                                interrupted ||= row?.error_code === IMPORT_JOB_INTERRUPTED;
                            } catch { /* keep what the run itself knows */ }
                        }
                        const cutOff = interrupted && summary.cancelled && !cancelledByCaller;
                        let finalStatus: 'cancelled' | 'succeeded' | 'failed' = cutOff ? 'failed'
                            : cancelledByCaller || summary.cancelled ? 'cancelled' : 'succeeded';
                        // A job that was not cancelled, had rows, and created,
                        // updated or skipped none of them accomplished nothing: it
                        // ends `failed`, not `succeeded` (maintainer ruling B,
                        // record 6509036166). Decided after every cancel re-check
                        // above, so a cancel still wins. `ok` is not the test: a
                        // skipped row is not counted in it. A zero-row job, an
                        // all-skipped job and a partly-failed job stay `succeeded`
                        // on purpose; a dry run follows the same rule.
                        const everyRowFailed = finalStatus === 'succeeded' && summary.total > 0
                            && summary.created + summary.updated + summary.skipped === 0;
                        if (everyRowFailed) finalStatus = 'failed';
                        await finish({
                            ...(cutOff ? interruptedEnding({ processed_rows: summary.processed, total_rows: prepared.rows.length }) : {}),
                            status: finalStatus,
                            ...(interrupted && !summary.cancelled ? { error: null, error_code: null } : {}),
                            ...(everyRowFailed ? { error: IMPORT_JOB_EVERY_ROW_FAILED } : {}),
                            processed_rows: summary.processed,
                            created_count: summary.created,
                            updated_count: summary.updated,
                            skipped_count: summary.skipped,
                            error_count: summary.errors,
                            ...(prepared.documents ? { document_counts: documentCounts(summary) } : {}),
                            results: capImportResults(summary.results),
                            completed_at: new Date().toISOString(),
                        });
                    } catch (err: any) {
                        await finish({
                            status: 'failed',
                            error: String(err?.message ?? err).slice(0, 1000),
                            error_code: null, // a reader may have named an interruption
                            completed_at: new Date().toISOString(),
                        });
                    } finally {
                        job.stop();
                        this.cancelledImportJobs.delete(jobId);
                    }
                })();
            } catch (error: any) {
                handleRouteError(res, error, String(req.params?.object || ''));
            }
        },
        metadata: {
            summary: 'Create an asynchronous import job (large files, up to 50k rows)',
            tags: ['data', 'import'],
        },
    });

    // POST /data/import/jobs/:jobId/cancel — request cancellation.
    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/import/jobs/:jobId/cancel`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const jobId = String(req.params.jobId || '');
                const row = await readImportJob(p, jobId, environmentId, context);
                if (!row) {
                    res.status(404).json({ code: 'NOT_FOUND', error: `No import job ${jobId}` });
                    return;
                }
                const status = String(row.status ?? '');
                if (status === 'pending' || status === 'running') {
                    // Signal the in-process worker and mark the durable row.
                    // [#44861] ⛔ No `completed_at` here: the worker writes rows until
                    // its next boundary, and sets it when it stops. Until then the
                    // job cannot be undone, and if the worker is gone a later read
                    // sets it (`settleImportJob`).
                    this.cancelledImportJobs.add(jobId);
                    try {
                        // [ADR-0103] engine-owned
                        const jobCancelRequest: ServerScopedDataRequest<UpdateDataRequest> = { object: IMPORT_JOB_OBJECT, id: jobId, data: { status: 'cancelled' }, context: { ...(context as any), isSystem: true }, ...(environmentId ? { environmentId } : {}) };
                        await p.updateData(jobCancelRequest);
                    } catch { /* worker will still stop via the in-memory flag */ }
                }
                res.json({ success: true });
            } catch (error: any) {
                handleRouteError(res, error, '');
            }
        },
        metadata: { summary: 'Cancel an in-flight import job', tags: ['data', 'import'] },
    });

    // POST /data/import/jobs/:jobId/undo — logical rollback of a finished
    // job: delete the records it created and restore the fields it updated
    // to their pre-import values (from the captured undo log). Runs in the
    // background, see `import-undo-run.ts`.
    this.routeManager.register({
        method: 'POST',
        path: `${dataPath}/import/jobs/:jobId/undo`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const jobId = String(req.params.jobId || '');
                const row = await readImportJob(p, jobId, environmentId, context);
                if (!row) {
                    res.status(404).json({ code: 'NOT_FOUND', error: `No import job ${jobId}` });
                    return;
                }
                if (row.reverted_at) {
                    res.status(409).json({ code: 'ALREADY_REVERTED', error: 'This import has already been undone' });
                    return;
                }
                // [#45260] One undo at a time: a second request answers how far it got.
                if (isUndoRunning(row)) {
                    res.json(importUndoStillRunning(row));
                    return;
                }
                if (!importJobUndoable(row)) {
                    res.status(422).json({ code: 'NOT_UNDOABLE', error: 'This import cannot be undone (too large, still running, or nothing was written)' });
                    return;
                }
                const objectName = String(row.object_name ?? '');
                // [#24380] The reversal writes run under the object's hooks,
                // record-change triggers and state machine for every caller but
                // the system principal, which keeps the skips; a historical job
                // keeps `preserveAudit` (#3549). See `importUndoWriteContext`.
                const writeCtx = importUndoWriteContext(context, row);
                const undo = new ImportUndoRun(globalThis.crypto.randomUUID(), row.undo_log, parseUndoLog(row.undo_log)!);

                // [#45260] The undo owns the job row from here on. Whoever wrote the
                // row since it was read did so first; when that was another undo,
                // this request answers like a second one.
                try {
                    await updateJobAt(p, jobId, undo.stored(), versionOf(row), environmentId, context);
                } catch (error: unknown) {
                    const now = await loadImportJob(p, jobId, environmentId, context);
                    if (!isUndoRunning(now)) throw error;
                    res.json(importUndoStillRunning(now));
                    return;
                }

                // [#24380] Every reversal that did not happen is reported per row: a
                // write a control refused (a hook, the state machine, a record lock)
                // or one that failed otherwise. The job's undo log keeps those rows,
                // so undoing again retries only what remains.
                const run = undo.run({
                    deleteRecord: (id) => {
                        const undoDeleteRequest: ServerScopedDataRequest<DeleteDataRequest> = { object: objectName, id, context: writeCtx, ...(environmentId ? { environmentId } : {}) };
                        return p.deleteData(undoDeleteRequest);
                    },
                    restoreRecord: (id, before) => {
                        const undoRestoreRequest: ServerScopedDataRequest<UpdateDataRequest> = { object: objectName, id, data: before, context: writeCtx, ...(environmentId ? { environmentId } : {}) };
                        return p.updateData(undoRestoreRequest);
                    },
                    exists: async (id) => {
                        const existsRequest: ServerScopedDataRequest<FindDataRequest> = {
                            object: objectName,
                            query: { object: objectName, where: { id }, fields: ['id'], limit: 1 },
                            context: { ...(context as any), isSystem: true }, // existence, not visibility
                            ...(environmentId ? { environmentId } : {}),
                        };
                        const found = await p.findData(existsRequest);
                        return (found?.records?.length ?? 0) > 0;
                    },
                    failure: (id, action, error) => importUndoFailure(id, action, error, objectName),
                    loadJob: () => loadImportJob(p, jobId, environmentId, context),
                    updateJob: (at, data) => updateJobAt(p, jobId, data, versionOf(at), environmentId, context),
                    onWriteError: (error) => logError(`[REST] could not store the progress of the undo of import job ${jobId}:`, error),
                }).catch((error: unknown) => logError(`[REST] the undo of import job ${jobId} stopped:`, error));

                // A short undo answers its outcome. A longer one goes on without the
                // request, and the job's progress says how it ends.
                let timer: ReturnType<typeof setTimeout> | undefined;
                await Promise.race([run, new Promise<void>((resolve) => { timer = setTimeout(resolve, IMPORT_UNDO_ANSWER_MS); })]);
                clearTimeout(timer);
                const { deleted, restored, failures, finished, reverted, unrecorded } = undo;
                res.json({
                    success: reverted, jobId, object: objectName, deleted, restored, failed: failures.length, failures: [...failures],
                    ...(finished ? (unrecorded ? { unrecorded } : {}) : { running: true }),
                });
            } catch (error: any) {
                handleRouteError(res, error, '');
            }
        },
        metadata: { summary: 'Undo (logically roll back) a finished import job', tags: ['data', 'import'] },
    });

    // GET /data/import/jobs/:jobId/results — progress + capped per-row report.
    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/import/jobs/:jobId/results`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const jobId = String(req.params.jobId || '');
                const row = await readImportJob(p, jobId, environmentId, context);
                if (!row) {
                    res.status(404).json({ code: 'NOT_FOUND', error: `No import job ${jobId}` });
                    return;
                }
                const stored = row.results;
                const items = Array.isArray(stored?.items) ? stored.items : Array.isArray(stored) ? stored : [];
                res.json({ ...importJobToProgress(row), results: items, resultsTruncated: !!stored?.truncated });
            } catch (error: any) {
                handleRouteError(res, error, '');
            }
        },
        metadata: { summary: 'Import job results (capped per-row report)', tags: ['data', 'import'] },
    });

    // GET /data/import/jobs/:jobId — live progress counters.
    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/import/jobs/:jobId`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const jobId = String(req.params.jobId || '');
                const row = await readImportJob(p, jobId, environmentId, context);
                if (!row) {
                    res.status(404).json({ code: 'NOT_FOUND', error: `No import job ${jobId}` });
                    return;
                }
                res.json(importJobToProgress(row));
            } catch (error: any) {
                handleRouteError(res, error, '');
            }
        },
        metadata: { summary: 'Import job progress', tags: ['data', 'import'] },
    });

    // GET /data/import/jobs — history list (newest first).
    this.routeManager.register({
        method: 'GET',
        path: `${dataPath}/import/jobs`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const p = await this.resolveProtocol(environmentId, req);
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                // [#6877] `?status=queued&status=running` dropped the filter
                // entirely (the `typeof` guard), and a repeated `?limit=`
                // fell back to the default page — both answered 200 with a
                // row set the caller did not ask for.
                if (refuseRepeatedQueryParams(req, res, ['object', 'status', 'limit', 'offset'])) return;
                const q = req.query ?? {};
                const filter: Record<string, any> = {};
                if (typeof q.object === 'string' && q.object) filter.object_name = q.object;
                if (typeof q.status === 'string' && q.status) filter.status = q.status;
                // [#20061] Parsed through the DECLARED `ListImportJobsRequestSchema`
                // (limit `int().min(1).max(200).default(50)`, offset
                // `int().min(0).default(0)`) rather than clamped: `?limit=0` used to
                // answer the 50-row default and `?limit=500` 200 rows, both `200`.
                // Absent and empty keep the declared defaults, as they always did.
                const limit = readDeclaredQueryNumber(q, 'limit',
                    ListImportJobsRequestSchema.shape.limit, { emptyIsAbsent: true });
                const offset = readDeclaredQueryNumber(q, 'offset',
                    ListImportJobsRequestSchema.shape.offset, { emptyIsAbsent: true });
                const jobsListRequest: ServerScopedDataRequest<FindDataRequest> = {
                    object: IMPORT_JOB_OBJECT,
                    // [#16337] Canonical QueryAST, not the wire dialect this
                    // literal used to speak (`$filter` / `$orderby` / `$top` /
                    // `$skip`). The normalizer folds those onto exactly these
                    // keys and the record sort form onto exactly this node
                    // list, so the option bag reaching `engine.find` is
                    // unchanged — pinned in `rest-server-canonical-query-ast.test.ts`.
                    query: {
                        object: IMPORT_JOB_OBJECT,
                        where: filter,
                        orderBy: [{ field: 'created_at', order: 'desc' }],
                        limit,
                        offset,
                    },
                    ...(environmentId ? { environmentId } : {}),
                    ...(context ? { context } : {}),
                };
                // [#47112] A caller who may not read the job object lists the jobs
                // they started, see `import-job-starter.ts`. A caller who may read
                // it lists what that permission shows, their own jobs among them.
                // The engine keeps to the active organization where the deployment
                // has a wall; `isOwnImportJob` keeps to it everywhere.
                const starter = importJobStarter(context);
                const listJobs = async (): Promise<any[]> => {
                    try {
                        return jobRowsOf(await p.findData(jobsListRequest));
                    } catch (error: unknown) {
                        if (starter === undefined || !isReadRefusal(error)) throw error;
                        const ownJobsRequest: ServerScopedDataRequest<FindDataRequest> = {
                            ...jobsListRequest,
                            query: { ...jobsListRequest.query, object: IMPORT_JOB_OBJECT, where: { ...filter, created_by: starter } },
                            context: { ...(context as any), isSystem: true },
                        };
                        return jobRowsOf(await p.findData(ownJobsRequest)).filter((row) => isOwnImportJob(row, context));
                    }
                };
                let rows = await listJobs();
                // [#44861] End the jobs on this page whose worker is gone, then list
                // again: a `status` filter must not answer the state they just left.
                const abandoned = rows.filter((row) => jobWatch.isAbandoned(row));
                if (abandoned.length > 0) {
                    for (const row of abandoned) await settleJob(row, p, environmentId, context);
                    rows = await listJobs();
                }
                res.json({ jobs: rows.map(importJobToSummary) });
            } catch (error: any) {
                handleRouteError(res, error, '');
            }
        },
        metadata: { summary: 'List import jobs (history)', tags: ['data', 'import'] },
    });

    // GET  /data/:object/export  — streaming export (M10.21 / C.21)
    // POST /data/:object/export  — the same export, its parameters in a JSON body
    //
    // One handler, two transports: the POST exists because a long `filter` does
    // not fit in an address. `readExportRequestBody` (`./export-request-body.ts`)
    // puts its body where the GET has its query string, and everything below
    // runs alike for both.
    //
    // Parameters:
    //   format=csv|json|xlsx (default: csv. json emits a JSON array, xlsx a workbook.
    //                        Any other value, empty included, is a 400.)
    //   fields=a,b,c        (every format. csv / xlsx write exactly these columns and
    //                        json rows carry exactly these keys, in list order; a key
    //                        the read did not return is absent from a json row.
    //                        `<lookup>.<field>` is one field of the related record,
    //                        see `./export-related-columns.ts`; a dotted name that is
    //                        no such column is a 400, or an empty column where the
    //                        caller may not read every field it is looked up among.
    //                        Default for csv / xlsx: the object schema's fields minus
    //                        those declared `hidden`; falls back to keys of the first
    //                        row. Without it json writes each row as the read returns it.)
    //   filter=<json>       ($filter as URL-encoded JSON, same shape as list endpoint)
    //   search=<term>       (full-text term, same semantics as the list endpoint's
    //                        $search; composes with `filter` rather than replacing it)
    //   searchFields=a,b    (optional ADR-0061 override for which fields `search` scans)
    //   orderby=field:desc  (optional ordering, mirrors $orderby semantics)
    //   header=false        (omit the header row for csv / xlsx; default true)
    //   limit=<n>           (at most `EXPORT_MAX_ROWS`; absent: every matching row up
    //                        to that many)
    //   page=<n>            (driver chunk size, default 500, max 5000)
    //   fileNamePrefix=<text> (the first part of the file's name, in the label's
    //                        place; the stamp and the ending stay)
    //   template=true       (an xlsx IMPORT template instead of the data — see
    //                        `answerImportTemplate`; `false` or absent is the export)
    //
    // Values are formatted for readability from the object schema: lookup /
    // user fields resolve to a name (via injected $expand), select fields to
    // their option label, booleans to the caller's yes / no words, dates to
    // YYYY-MM-DD. When the schema is unavailable the raw stored values stream
    // through unchanged, but for the csv rule below.
    //
    // [#25078] csv only, on both paths: a text cell its consumer would
    // interpret is written in a form that consumer reads as text, by the CSV
    // text-cell rule (`markCsvTextCell`, `./export-format.ts`), and the CSV
    // import parse reverses exactly that (`parseCsvToRows`), so the file
    // re-imports to the stored value (one exception: `unmarkCsvTextCell`).
    // xlsx and json are unaffected.
    //
    // [#34163] csv only: a body with content opens with one UTF-8 byte-order
    // mark (`UTF8_BOM`), so Excel reads the saved file as UTF-8; an export
    // that writes nothing stays a zero-byte file. json and xlsx carry none.
    //
    // [#24945] Boolean / toggle cells are written in the language of the
    // header row: `templateText(locale).booleanWords` (yes / no, or 是 / 否 for
    // a `zh*` locale), for the locale the header labels are translated to
    // (`Accept-Language`, then `?locale=`, then the i18n service's default).
    // The importer reads both languages back, so the file re-imports.
    //
    // [#8373] `datetime` cells render in the caller's BUSINESS timezone
    // (`ExecutionContext.timezone`), so the file agrees with the screen;
    // with no timezone resolved they render in UTC, as they always did.
    // `date` stays a timezone-naive calendar day (ADR-0053).
    //
    // A zero-row result still emits the header row when the column set is
    // authoritative (the security service's readable projection, or an explicit
    // `fields=`). The import template is `template=true`, not this. Without a
    // projection it stays headerless, so FLS-hidden column names never leak.
    //
    // Writes the file as it reads; the xlsx path pipes exceljs' streaming
    // writer straight onto the response. The HTTP adapter hands the file over
    // when this handler ends, so the finished file waits in memory
    // (`EXPORT_MAX_BYTES` bounds it).
    // Filename suggests `${objectLabel}-${YYYYMMDD}-${HHMMSS}.${ext}` for
    // browsers (localized label via RFC 5987 `filename*`, ASCII fallback
    // from the API name — see exportContentDisposition). `fileNamePrefix=`
    // takes the label's place.
    //
    // xlsx only: select / radio cells are coloured with their option's
    // `color` as the font colour (white cell background) when the effective
    // limit is <= 10000, or, without `limit=`, when that few rows match. Larger
    // exports drop styling for performance and set
    // `X-Export-Styles: dropped` (else `applied`); csv / json are unaffected.
    const registerExport = (
        verb: 'GET' | 'POST',
        summary: string,
        readRequest: (caller: any) => ExportRequestRead,
    ) => this.routeManager.register({
        method: verb,
        path: `${dataPath}/:object/export`,
        handler: async (caller: any, res: any) => {
            let req = caller;
            // [#30955] The export this request is running, once it began
            // reading: the ledger's `export` row is recorded from it after the
            // stream ends, completed or failed. Unset for every request the
            // door refuses first, which is no export and records nothing.
            let exportRun: Omit<DataExportAuditEvent, 'outcome' | 'truncated'> | undefined;
            // What the export's last read said about the rows past its page.
            let exportLastPage: ExportPageMarkers | undefined;
            // [#45725] Rows may have been written, and the export has failed.
            let bodyBegun = false;
            let failed = false;
            const environmentId = isScoped ? req.params?.environmentId : undefined;
            try {
                const p = await this.resolveProtocol(environmentId, req);
                // [#44103] Who is asking is settled on the request as it
                // arrived, before a body is read. A body the transport refuses
                // (malformed JSON, a size over its limit) answers for itself as
                // soon as it is touched, so reading it first would tell an
                // anonymous caller about the body instead of `401`.
                let context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                const asked = readRequest(caller);
                req = asked.req;
                // A GET's request is still the caller's own. A POST's body may
                // name the `locale`, which the context above could not see.
                if (req !== caller) context = { ...context, locale: this.extractLocale(req) ?? context.locale };
                const objectName = String(req.params.object || '');
                if (!objectName) {
                    res.status(400).json({ code: 'INVALID_REQUEST', error: 'object is required' });
                    return;
                }
                // [#20896] Which door's gates judge the request is decided by
                // what the caller ASKED for: `template=true` asks for the
                // import template, which the IMPORT door's gates judge (see
                // `enforceImportTemplateGates`); everything else is the
                // export, judged exactly as before. Only the `template`
                // value is read here, so a template request that also names
                // a row parameter is still one — and is refused 400 below,
                // after these gates, as it was after the export's.
                if (readTemplateMode({ template: req.query?.template }).kind === 'template') {
                    if (await this.enforceImportTemplateGates(req, res, p, environmentId, objectName, context)) return;
                } else {
                    if (await this.enforceApiAccess(req, res, p, environmentId, 'export', context)) return;
                    // [#3544] …then the USER-level one. The object may expose
                    // export while THIS caller's permission sets deny it.
                    if (await this.enforceExportPermission(req, res, environmentId, objectName, context)) return;
                }
                // [#6877] The worst measured outcome on this surface:
                // `?limit=1&limit=2` → `Number([...])` is `NaN` → `NaN || 0`
                // is `0` → `Math.max(1, 0)` is `1`, so the caller downloaded
                // a ONE-ROW export with a 200 and no indication. `?filter=`
                // was the second: an array passes `typeof … === 'object'`,
                // so `['{…}','{…}']` was handed to `findData` as the filter.
                //
                // `fields` and `searchFields` are NOT listed — both already
                // read the array arm on purpose (`Array.isArray(q.fields)`
                // a few lines down), and columns are genuinely a list.
                // [#7606] Recognition runs BEFORE arity, per the rule stated
                // in `query-allowlist.ts`: "I do not know this parameter"
                // outranks "this parameter I do know was supplied twice", so
                // a request committing both errors is told the more
                // fundamental one. Both gates answer the SAME envelope here
                // (nested ADR-0112 `VALIDATION_ERROR`), so composing them
                // adds no second dialect to this route — the divergence
                // recorded in #8001 is between the LIST route's
                // `INVALID_FILTER` and this one, and is left exactly as it
                // was: `filter` is inside the closed set below, so a
                // repeated `?filter=` still reaches the multiplicity gate
                // and still answers what it answered before.
                if (refuseUnknownQueryParams(req, res, DATA_EXPORT_PARAMS)) return;
                if (asked.refusal !== undefined) {
                    sendEnvelopeError(res, 400, 'VALIDATION_ERROR', asked.refusal);
                    return;
                }
                if (refuseRepeatedQueryParams(req, res,
                    ['format', 'header', 'limit', 'page', 'filter', 'search', 'orderby', 'template', 'mappingName', 'fileNamePrefix'])) return;
                const q = req.query ?? {};
                // [#18386] `?template=true` answers the import template and
                // returns before a single export header is set, so without it
                // everything below runs exactly as it did before the mode
                // existed.
                const templateMode = readTemplateMode(q);
                if (templateMode.kind === 'refused') {
                    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: templateMode.message } });
                    return;
                }
                if (templateMode.kind === 'template') {
                    await this.answerImportTemplate(req, res, p, environmentId, objectName, context, q);
                    return;
                }
                // [#27500] Read, not coerced: a value outside the set this door
                // serves used to fall through to csv, so `format=pdf`,
                // `format=xml` and `format=` answered `200` with a csv file the
                // caller never asked for. An ABSENT `format` is still csv; a
                // present one must name a served format, the empty value
                // included (as `limit=` above is refused rather than read as
                // absent). Trimmed and case-insensitive, the reading the
                // template mode above gives the same parameter. The set is the
                // one this route serves, not the spec's wider `ExportFormat`.
                const format = readExportFormat(q.format);
                if (format === undefined) {
                    sendEnvelopeError(res, 400, 'VALIDATION_ERROR',
                        `The "format" query parameter takes ${EXPORT_FORMATS.join(', ')}, got `
                        + `${JSON.stringify(q.format)}. Omit it for csv.`);
                    return;
                }
                // Header row toggle (csv / xlsx). Default on; `header=false` omits it.
                const includeHeader = String(q.header ?? 'true').toLowerCase() !== 'false';
                const MAX_CHUNK = 5_000;
                // Styled xlsx (per-cell font colour from select options) is far
                // heavier than a bare value dump, so cap it well below EXPORT_MAX_ROWS;
                // above this the export still succeeds, just without colours.
                const STYLE_ROW_CAP = 10_000;
                // [#20062] Read, not coerced: `?limit=abc` (and `?limit=`) used to
                // become `Number(…) || 0` → `Math.max(1, 0)` → a ONE-row export
                // answered `200`. No request schema is declared for this door, so
                // the reading is "a whole number"; the floor and the cap below
                // are this door's own and are unchanged.
                const limitParam = readDeclaredQueryNumber(q, 'limit',
                    UNDECLARED_WHOLE_NUMBER_PARAM, { emptyIsAbsent: false });
                // [#45725] No limit is no wish for fewer rows: such a file used to
                // end at 10,000 rows, with nothing in the answer that said so.
                const requestedLimit = limitParam !== undefined ? Math.max(1, limitParam) : EXPORT_MAX_ROWS;
                const limit = Math.min(requestedLimit, EXPORT_MAX_ROWS);
                // [#20139] Deliberately NOT read through `readDeclaredQueryNumber`
                // — the one ledgered exemption of the family's census
                // (`rest-server-query-number-census.test.ts`, which also pins
                // why). `page` sets only the CHUNK size of the `findData` loop
                // below: whatever it holds, readable or not, the export streams
                // the same rows in the same order, so no value of it can widen or
                // substitute the answer, and refusing one would turn a correct
                // export into a `400`.
                //
                // [#25229] …which is why it is TRUNCATED where it is read: the
                // chunk becomes each `findData`'s `limit`, and the normalizer
                // refuses a fractional window (`?page=100.5` was a `take` of
                // 100.5, answered 400 naming `limit`, a parameter the caller
                // never wrote).
                const { maxPageSize = Infinity, rowBudget = Infinity } = resolveQueryReadLimits();
                const chunkSize = Math.min(MAX_CHUNK, Math.max(50, q.page != null ? Math.trunc(Number(q.page)) || 500 : 500),
                    // [#45725] What the deployment refuses in one read is not asked for.
                    maxPageSize, rowBudget);
                // Colour cells only for xlsx within the style cap; decided
                // before the first byte. A caller's own limit decides it here,
                // and a file without one by what the first read says matches.
                let styled = format === 'xlsx' && limit <= STYLE_ROW_CAP;

                let filter: any = undefined;
                // [#44286] The caller's own text, when it is JSON but holds no
                // filter (`null`, `0`, `""`, `"open"`). Untyped, as the list
                // route's `req.query` is: `QueryWithTransport` declares no text.
                let unusableFilterText: any = undefined;
                if (typeof q.filter === 'string' && q.filter.length > 0) {
                    try { filter = JSON.parse(q.filter); }
                    catch {
                        res.status(400).json({ code: 'INVALID_FILTER', error: 'filter must be JSON' });
                        return;
                    }
                    if (filter === null || typeof filter !== 'object') unusableFilterText = q.filter;
                } else if (q.filter && typeof q.filter === 'object') {
                    filter = q.filter;
                }

                // Full-text term, same semantics as the list endpoint's `$search`.
                // Without it this route could only ever mirror the FILTER half of a
                // list, so a user who searched and then exported downloaded the
                // unsearched superset — more rows than the screen showed, with
                // nothing to indicate it. `$search` composes with `$filter` inside
                // `findData`, so both halves apply.
                const search = typeof q.search === 'string' && q.search.trim().length > 0
                    ? q.search.trim()
                    : undefined;
                // ADR-0061 override for which fields the term scans. Only meaningful
                // alongside `search`; ignored on its own.
                //
                // [#27484] A value naming no field (`searchFields=`, `=,`) is
                // kept as the empty list rather than read as absent, so
                // `findData`'s search-fields gate refuses it exactly as on the
                // list door. Read as absent, the export scanned the object's
                // default search fields: a file of rows the caller's narrowing
                // excluded.
                let searchFields: string[] | undefined;
                if (typeof q.searchFields === 'string') {
                    searchFields = q.searchFields.split(',').map((s: string) => s.trim()).filter(Boolean);
                } else if (Array.isArray(q.searchFields)) {
                    searchFields = q.searchFields.filter((s: any) => typeof s === 'string' && s.length > 0);
                }

                let orderby: any = undefined;
                if (typeof q.orderby === 'string' && q.orderby.length > 0) {
                    // Accept "field:dir,field2:dir" shorthand or a JSON object.
                    if (q.orderby.startsWith('{') || q.orderby.startsWith('[')) {
                        // [#4181] Same rule as `filter` two blocks up: a sort
                        // the server cannot parse is refused, not dropped.
                        // Lower stakes than a dropped filter (the row SET is
                        // unchanged, only its order), but a caller taking
                        // "latest N" via orderby+top silently got an
                        // arbitrary N.
                        try {
                            orderby = JSON.parse(q.orderby);
                        } catch {
                            res.status(400).json({ code: 'INVALID_REQUEST', error: 'orderby must be JSON' });
                            return;
                        }
                    } else {
                        const obj: Record<string, 'asc' | 'desc'> = {};
                        for (const part of q.orderby.split(',')) {
                            const [field, dir] = part.split(':').map((s: string) => s.trim());
                            if (field) obj[field] = dir?.toLowerCase() === 'desc' ? 'desc' : 'asc';
                        }
                        if (Object.keys(obj).length > 0) orderby = obj;
                    }
                }

                // Resolve fields: explicit param > schema fields > derived from first row.
                let fields: string[] | undefined;
                // Whether `fields` (the export columns) were derived from the object
                // schema rather than an explicit `?fields=` request. Only schema-derived
                // headers are narrowed to the FLS-readable set (#3391); an explicit
                // request is honored as asked (values still masked to empty).
                let fieldsFromSchema = false;
                if (typeof q.fields === 'string' && q.fields.length > 0) {
                    fields = q.fields.split(',').map((s: string) => s.trim()).filter(Boolean);
                } else if (Array.isArray(q.fields)) {
                    fields = q.fields.filter((s: any) => typeof s === 'string' && s.length > 0);
                }
                // [#24183] The caller named the columns. Nothing below narrows
                // or reorders an explicit list, so `fields` stays exactly this
                // for every format, json included.
                const fieldsExplicit = !!fields && fields.length > 0;

                // Field metadata drives readable formatting (lookup names, select
                // labels, yes / no words, formatted dates) and the $expand that resolves
                // references. Best-effort: when the schema is unavailable the export
                // falls back to raw values, byte-identical to the un-formatted path.
                let metaMap = new Map<string, ExportCellMeta>();
                // Localized object display label (e.g. 合同) — drives the
                // suggested download filename below.
                let objectLabel: string | undefined;
                let federated = false;
                // Field metadata comes from the same place `findData` resolves
                // the object: `getMetaItem` is registry-first (DB fallback), so
                // it returns the live `ObjectSchema` whose `fields` is an object
                // map. The read hands back the envelope `{ type, name, item }`
                // — one shape, unconditionally, since #5563 — so the schema
                // document is read straight off `.item`. Legacy
                // `getObjectSchema` is consulted as a last resort so existing
                // test doubles keep working. The same read serves the export's
                // object and each reference field's target object below.
                const readObjectSchema = async (name: string): Promise<any> => {
                    let schema: any = undefined;
                    if (typeof (p as any).getMetaItem === 'function') {
                        const res: any = await (p as any).getMetaItem({ type: 'object', name });
                        schema = res?.item;
                    }
                    if (!schema && typeof (p as any).getObjectSchema === 'function') {
                        schema = await (p as any).getObjectSchema(name, environmentId);
                    }
                    return schema;
                };
                // [#24945] The file's language, read once for both of its halves:
                // the header labels below are translated with THIS i18n service,
                // which `extractLocale` also reads the request's locale from (its
                // default locale is the last fallback), and the boolean cells are
                // written in the words of the same locale — the pair the import
                // template offers (`templateText`, `./import-template.ts`). One
                // service and one locale, so the header and the cells cannot read
                // two different languages.
                const i18n = await this.resolveI18nService(environmentId, req).catch(() => undefined);
                const booleanWords = templateText(this.extractLocale(req, i18n)).booleanWords;
                try {
                    let schema: any = await readObjectSchema(objectName);
                    // Localize field labels to the request locale (Accept-Language /
                    // `?locale=`) the same way the metadata endpoints do, so the
                    // export header row matches the UI column headers instead of
                    // leaking the raw, untranslated `field.label` values.
                    schema = await this.translateMetaItem(req, 'object', environmentId, schema, i18n);
                    if (typeof schema?.label === 'string' && schema.label.length > 0) {
                        objectLabel = schema.label;
                    }
                    federated = isFederatedObject(schema);
                    metaMap = buildFieldMetaMap(schema);
                    if (!fields || fields.length === 0) {
                        // [#24143] The default columns are the fields the object
                        // SHOWS by default: a field declared `hidden` ("Hidden from
                        // default UI", `FieldSchema.hidden`) is not one. Without
                        // this the hidden `__search` companion became an empty
                        // "Search Index" column on every export. Column selection
                        // only: `metaMap` keeps every field, so an explicit
                        // `?fields=` naming a hidden field is answered as before.
                        // `templateFieldDefs` reads the field definitions under
                        // the same names `buildFieldMetaMap` gives them.
                        const defs = templateFieldDefs(schema);
                        const names = [...metaMap.keys()].filter(
                            (name) => (defs.get(name) as { hidden?: unknown } | undefined)?.hidden !== true,
                        );
                        if (names.length > 0) { fields = names; fieldsFromSchema = true; }
                    }
                } catch { /* fall back to first-row derivation + raw values */ }

                // A lookup cell names the referenced record by the TARGET
                // object's title field (ADR-0079), read once per target here and
                // handed to the formatter on the field meta. Best-effort per
                // target, never throws: an unreadable target schema keeps that
                // column's key-list fallback.
                metaMap = await withReferenceTitleFields(metaMap, readObjectSchema);

                // Expand reference fields so lookup/user ids resolve to their record
                // (and thus a name). Batched $in inside findData — no N+1.
                let expandFields = referenceFieldNames(metaMap);

                // [#43831] The caller's `<lookup>.<field>` columns. A list that
                // names none leaves everything below as it was.
                const related = fieldsExplicit
                    ? await planRelatedColumns(fields!, metaMap, objectName,
                        async (target) => this.translateMetaItem(req, 'object', environmentId, await readObjectSchema(target), i18n),
                        callerReads(() => this.resolveSecurityService(environmentId, req), context))
                    : undefined;
                if (related && 'refused' in related) {
                    sendEnvelopeError(res, 400, 'INVALID_FIELD', relatedColumnRefusal(related.refused), { details: { column: related.refused } });
                    return;
                }
                // What a direct export of each object those columns read answers this caller.
                const denied = related && await judgeRelatedExport(
                    related.columns, objectName,
                    (target) => this.exportDenial(req, p, environmentId, target, context),
                );
                if (denied) {
                    denied.denial(res, denied.column.name);
                    return;
                }
                if (related) {
                    metaMap = related.metaMap;
                    expandFields = Object.keys(related.expand);
                }

                // [#8373] The clock every `datetime` cell below renders in.
                // The business timezone is ALREADY on the context resolved
                // at the top of this handler (`resolveLocalizationContext`'s
                // platform-default → global → tenant cascade, assembled onto
                // `ExecutionContext.timezone`) — the export formatter simply
                // never asked for it, so every date/datetime column streamed
                // UTC while the UI rendered the business zone. `undefined`
                // keeps the historical UTC rendering, byte for byte.
                const timezone = typeof (context as any)?.timezone === 'string' && (context as any).timezone
                    ? String((context as any).timezone)
                    : undefined;

                // [#3547] Column projection ≡ list's field-level security — the
                // LONG-TERM correct path. Ask the security service which fields the
                // caller may READ under this context (the SAME field mask the read
                // middleware applies, so it can never drift) and narrow the
                // schema-derived header to that set BEFORE streaming. This replaces
                // inferring readability from the first masked data chunk (#3498): it
                // is immune to an all-readable-but-all-null column (which a driver may
                // omit from every row) and to an empty result set (which left the
                // masked-row inference with nothing to narrow). Explicit `?fields=`
                // requests are honored as asked (fieldsFromSchema=false → untouched;
                // values still masked to empty by the read path). When no security
                // service is reachable (no plugin-security / single-kernel without a
                // provider) the per-chunk masked-row inference below remains as the
                // fallback, so there is zero regression.
                let readableProjected = false;
                if (fieldsFromSchema && fields && fields.length > 0) {
                    try {
                        const security = await this.resolveSecurityService(environmentId, req);
                        if (security && typeof security.getReadableFields === 'function') {
                            const readable = await security.getReadableFields(objectName, context);
                            if (Array.isArray(readable)) {
                                const readableSet = new Set(readable);
                                fields = fields.filter((f) => readableSet.has(f));
                                readableProjected = true;
                            }
                        }
                    } catch { /* fall back to the masked-row inference below */ }
                }

                // Prepare streaming response. Set headers BEFORE first write.
                if (format === 'csv') {
                    res.header('Content-Type', 'text/csv; charset=utf-8');
                } else if (format === 'xlsx') {
                    res.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                } else {
                    res.header('Content-Type', 'application/json; charset=utf-8');
                }
                // [#8484] Same `timezone` the cells below render in — the
                // filename's stamp and the file's contents must not read
                // two different clocks. `undefined` keeps the historical
                // process-local stamp (NOT UTC — see the function's doc).
                res.header('Content-Disposition', exportContentDisposition(objectName, objectLabel, format, timezone, undefined, q.fileNamePrefix));
                res.header('X-Export-Format', format);
                res.header('X-Export-Limit', String(limit));
                res.header('Cache-Control', 'no-store');

                let exported = 0;
                let firstChunk = true;
                let skip = 0;
                let bytes = 0;
                const write = (chunk: string | Buffer) => {
                    bytes += Buffer.byteLength(chunk);
                    res.write(chunk);
                };
                let xlsx: Awaited<ReturnType<typeof createXlsxStream>> | null = null;

                // [#30955] Every gate has passed and the read begins: from here
                // on this request is an export, and the ledger records it.
                exportRun = {
                    context,
                    objectName,
                    format,
                    rowCount: 0,
                    limit,
                    requestedLimit,
                    limitCap: EXPORT_MAX_ROWS,
                    readQuery: {
                        ...(filter !== undefined ? { filter } : {}),
                        ...(search ? { search } : {}),
                        ...(search && searchFields ? { searchFields } : {}),
                    },
                };

                // The caller's filter stays beside the ids: a record that no
                // longer matches when it is read is left out.
                const whereListed = (ids: unknown[]): any => {
                    const listedIds = { id: { $in: ids } };
                    const own = isFilterAST(filter) ? parseFilterAST(filter) : filter;
                    return own && !Array.isArray(own) ? { $and: [own, listedIds] } : listedIds;
                };
                const readRecords = async (
                    take: number,
                    offset: number,
                    { ids, idsOnly, count = true }: { ids?: unknown[]; idsOnly?: boolean; count?: boolean } = {},
                ): Promise<any> => {
                    const expand = idsOnly ? [] : expandFields;
                    const findArgs: ServerScopedDataRequest<FindDataRequest> = {
                        object: objectName,
                        // [#16337] Canonical QueryAST. `expand` is spelled as
                        // the relation map the AST declares rather than as the
                        // comma list `$expand` accepted: the normalizer lowers
                        // that list to `{name: {object: name}}`, which is what
                        // this builds directly — same map, one fewer dialect.
                        // (The nested `object` naming the RELATION rather than
                        // its target is the normalizer's own lowering, kept
                        // byte-identical here on purpose.)
                        query: {
                            object: objectName,
                            // [#44286] Text that holds no filter goes on as the
                            // list route sends it, so `findData` refuses it by the
                            // list's own rule. Dropped here, it exported every row.
                            ...(unusableFilterText !== undefined
                                ? { filter: unusableFilterText }
                                : ids ? { where: whereListed(ids) }
                                    : filter ? { where: filter } : {}),
                            ...(search ? { search } : {}),
                            ...(search && searchFields ? { searchFields } : {}),
                            ...(orderby && !ids ? { orderBy: orderby } : {}),
                            ...(idsOnly ? { fields: ['id'] } : {}),
                            ...(expand.length > 0
                                ? {
                                    expand: Object.fromEntries(
                                        expand.map((rel): [string, { object: string; fields?: string[] }] =>
                                            [rel, related?.expand[rel] ?? { object: rel }]),
                                    ),
                                }
                                : {}),
                            limit: take,
                            offset,
                            ...(count ? {} : { count }),
                        },
                        ...(environmentId ? { environmentId } : {}),
                        ...(context ? { context } : {}),
                    };
                    return p.findData(findArgs);
                };
                // [#45725] The ids of the records after the first page, in the
                // order of the file. Pages by offset repeat a record for each one
                // that is added in front of them while the file is written, so
                // the rest is listed once and then read by id. Unset where the
                // records carry no id, and for an object of an external datasource,
                // whose service may take the ids in an address: read by offset.
                let listed: unknown[] | undefined;
                // A count that fails answers the rows so far as the total. It shows
                // when rows follow that total, or an earlier read had counted more.
                let counted = 0;
                let miscounted = false;
                const judgeCount = (result: any, offset: number): void => {
                    if (typeof result?.total !== 'number') return;
                    miscounted ||= result.total < counted
                        || (offset > 0 && offset >= counted && recordsOf(result).length > 0);
                    counted = Math.max(counted, result.total);
                };
                // One read, or as many as the deployment's read limits ask for. A
                // list as long as the row budget is counted, and one read more is
                // refused in the budget's own words.
                const listIds = async (): Promise<{ ids: Set<unknown>; hasMore?: unknown; total?: unknown }> => {
                    const ids = new Set<unknown>();
                    for (let offset = 0; ;) {
                        const take = Math.min(maxPageSize, limit - offset, Math.max(1, rowBudget - offset));
                        const page: any = await readRecords(take, offset, {
                            idsOnly: true, count: offset + take >= Math.min(limit, rowBudget),
                        });
                        judgeCount(page, offset);
                        const rows = recordsOf(page);
                        for (const row of rows) ids.add(row?.id);
                        offset += take;
                        if (offset >= limit || rows.length < take || (page?.hasMore === false && !miscounted)) {
                            return { ids, hasMore: page?.hasMore, total: page?.total };
                        }
                    }
                };

                while (exported < limit && !(listed && skip >= listed.length)) {
                    const ids = listed?.slice(skip, skip + Math.min(chunkSize, EXPORT_ID_BATCH));
                    const take = ids ? ids.length : Math.min(chunkSize, limit - exported, Math.max(1, rowBudget - skip));
                    const result: any = await readRecords(take, ids ? 0 : skip, { ids, count: !ids });
                    let read = recordsOf(result);
                    if (ids) {
                        // A record deleted since it was listed is not there.
                        const byId = new Map(read.map((row) => [row?.id, row]));
                        read = ids.map((id) => byId.get(id)).filter((row) => row !== undefined);
                    } else {
                        judgeCount(result, skip);
                        exportLastPage = result && typeof result === 'object' && !Array.isArray(result)
                            ? { hasMore: result.hasMore, total: result.total }
                            : undefined;
                    }
                    const rows = related ? read.map((row) => related.row(row)) : read;

                    if (format === 'xlsx' && firstChunk) {
                        // A read that gives no total leaves the colours on.
                        if (limitParam === undefined) styled = !(typeof result?.total === 'number' && result.total > STYLE_ROW_CAP);
                        // Signal whether select-option colours were applied.
                        // 'dropped' means the file may exceed the style cap, so
                        // the workbook is colourless but complete.
                        res.header('X-Export-Styles', styled ? 'applied' : 'dropped');
                    }
                    bodyBegun = true;

                    // [#27682] json's opening bracket follows the FIRST read, as
                    // csv's first byte does: the first `res.write` commits the
                    // response to a streaming 200, so writing it before
                    // `findData` turned a refused query into a 200 carrying a
                    // lone `[` instead of the 400 envelope. The loop always
                    // runs at least once (`limit` is at least 1), so the
                    // closing `]` below always has its opener.
                    if (format === 'json' && firstChunk) write('[');
                    // [#27755] The xlsx workbook writer opens after the first
                    // read for the same reason: opening it commits the stream
                    // too, so a refused query answered 200 instead of the 400
                    // envelope. Opened before the zero-row break, so an empty
                    // export is still a readable workbook.
                    // What the writer still holds when a later read fails is not
                    // written behind the error that answers then.
                    if (format === 'xlsx' && firstChunk) {
                        xlsx = await createXlsxStream({
                            write: (chunk: Buffer) => { if (!failed) write(chunk); },
                            // Ended below, once the last bytes are counted.
                            end: () => {},
                        }, styled);
                    }

                    if (rows.length === 0) {
                        if (!ids) break;
                        skip += take;
                        continue;
                    }

                    // Derive fields from the first row if schema lookup failed.
                    if ((!fields || fields.length === 0) && firstChunk) {
                        fields = Object.keys(rows[0] ?? {});
                    }

                    // [#3391] Column projection ≡ list's field-level security —
                    // FALLBACK path when the #3547 security-service projection above
                    // was unavailable (`!readableProjected`). The read middleware
                    // (FieldMasker) DELETES unreadable keys from each row, so a
                    // schema-derived header would still leak the *names* of FLS-hidden
                    // columns as empty cells. Narrow the schema-derived header to the
                    // keys actually present across the first masked chunk (their ∩
                    // with schema fields is implicit — `fields` already came from
                    // `metaMap.keys()`), so export headers match list's readable
                    // columns. Explicit `?fields=` requests are left untouched (values
                    // still masked to empty, as with list `$select`); a fully empty
                    // first chunk leaves the header as-is (same as today — no worse).
                    if (!readableProjected && fieldsFromSchema && firstChunk && fields && fields.length > 0) {
                        const readable = new Set<string>();
                        for (const row of rows) {
                            if (row && typeof row === 'object') {
                                for (const k of Object.keys(row)) readable.add(k);
                            }
                        }
                        if (readable.size > 0) {
                            fields = fields.filter((f) => readable.has(f));
                        }
                    }

                    if (format === 'csv') {
                        const text = rowsToCsv(fields ?? [], rows, firstChunk && includeHeader, metaMap, timezone, booleanWords);
                        // [#34163] The body's first write carries the UTF-8
                        // byte-order mark in front of it, once: the header row,
                        // or the first data row under `header=false`. The
                        // answer's `charset=utf-8` does not travel with the
                        // saved file, and Excel reads a csv without the mark in
                        // the system ANSI code page, so every non-ASCII header
                        // and cell opened garbled. The csv import strips one
                        // leading mark (`parseCsvToRows`), so the file
                        // re-imports unchanged.
                        write(firstChunk ? UTF8_BOM + text : text);
                    } else if (format === 'xlsx') {
                        if (firstChunk && includeHeader) {
                            xlsx!.ws.addRow((fields ?? []).map((f) => headerLabel(f, metaMap))).commit();
                        }
                        const cols = fields ?? [];
                        for (const row of rows) {
                            const r = xlsx!.ws.addRow(formatRowCells(row, cols, metaMap, timezone, booleanWords));
                            if (styled) {
                                cols.forEach((f, i) => {
                                    const argb = cellFontColor(row?.[f], metaMap.get(f));
                                    if (argb) r.getCell(i + 1).font = { color: { argb } };
                                });
                            }
                            r.commit();
                        }
                    } else {
                        // [#24183] An explicit `?fields=` is json's column set as
                        // it is csv's and xlsx's: each row carries exactly the
                        // named keys, in list order, read from the same resolved
                        // `fields` the other two arms write. A named key the read
                        // did not return (field-level security deletes it, the
                        // read strips the search companion) stays absent rather
                        // than being invented as `null` — the answer the list
                        // door gives the same `$select`.
                        for (let i = 0; i < rows.length; i++) {
                            const prefix = (firstChunk && i === 0) ? '' : ',';
                            const row = fieldsExplicit ? pickExportKeys(rows[i], fields!) : rows[i];
                            write(prefix + JSON.stringify(formatRowForJson(row, metaMap, timezone, booleanWords)));
                        }
                    }
                    exported += rows.length;
                    exportRun.rowCount = exported;
                    skip += take;
                    if (bytes > EXPORT_MAX_BYTES) throw exportTooLarge();
                    const isFirst = firstChunk;
                    firstChunk = false;
                    // At the row budget the count decides: one read more is refused.
                    if (!ids && (rows.length < take
                        || (skip >= rowBudget && result?.hasMore === false && !miscounted))) break;
                    if (isFirst && !federated && exported < limit && result?.hasMore !== false
                        && read.every((row) => row?.id != null)) {
                        const { ids: all, hasMore, total } = await listIds();
                        for (const row of read) all.delete(row.id);
                        if ([...all].every((id) => id != null)) {
                            const room = limit - exported;
                            listed = [...all].slice(0, room);
                            skip = 0;
                            exportLastPage = { hasMore: all.size > room || hasMore, total, listed: true };
                        }
                    }
                }
                // [#3547] Zero rows: still emit the header when the column set is
                // AUTHORITATIVE. "Export columns don't depend on row content" is
                // only true if it also holds at zero rows — and the readable
                // projection above is derived from schema + context, so an empty
                // result has an exact header to write (which also makes an empty
                // export a usable import template). An explicit `?fields=` is
                // authoritative for the same reason: the caller named the columns.
                //
                // Deliberately NOT emitted when the header is schema-derived and
                // the projection was unavailable (`fieldsFromSchema &&
                // !readableProjected`): the masked-row fallback has no rows to
                // narrow with, so writing the full schema header would name
                // FLS-hidden columns — precisely the leak #3391 closes. That path
                // keeps today's headerless empty file.
                if (
                    firstChunk && includeHeader && fields && fields.length > 0 &&
                    (readableProjected || !fieldsFromSchema)
                ) {
                    if (format === 'csv') {
                        // [#34163] The header row is this body's first write,
                        // so it carries the mark as the first chunk's does.
                        res.write(UTF8_BOM + rowsToCsv(fields, [], true, metaMap));
                    } else if (format === 'xlsx') {
                        xlsx!.ws.addRow(fields.map((f) => headerLabel(f, metaMap))).commit();
                    }
                    // json has no header concept — the empty array is already correct.
                }

                if (format === 'json') {
                    res.write(']');
                    res.end();
                } else if (format === 'xlsx') {
                    await xlsx!.finalize();
                    if (bytes > EXPORT_MAX_BYTES) throw exportTooLarge();
                    res.end();
                } else {
                    res.end();
                }
            } catch (error: any) {
                failed = true;
                // Best-effort error envelope; after the first written row only
                // the throw below makes it the answer.
                try { handleRouteError(res, error, String(req.params?.object || '')); }
                catch { try { res.end(); } catch { /* swallow */ } }
                // [#30955] An export that failed after it began reading is
                // still an export: rows may already have left in the part of
                // the stream that was written. Its row carries the status and
                // machine code the shared resolver reads off the error —
                // never the error's text, which a driver can fill with a
                // comparand.
                // An object name the registry does not know is the one read
                // refusal that writes no row: no object, so no data moved, and
                // the name is only the caller's path text, unverified.
                if (exportRun) {
                    const { status, code } = resolveThrownHttpError(error, 500);
                    if (code === 'OBJECT_NOT_FOUND' && !bodyBegun) return;
                    await recordDataExport(this, environmentId, req, {
                        ...exportRun,
                        truncated: exportTruncatedAtLimit(exportRun.rowCount, exportRun.limit, exportLastPage),
                        outcome: 'failed',
                        status,
                        ...(typeof code === 'string' && code.length > 0 ? { errorCode: code } : {}),
                    });
                }
                // [#45725] A handler that returns after a write has answered: the
                // caller got a 200 with the rows so far, on a stream that nothing
                // ends. Thrown on, the server sends the envelope above instead.
                if (bodyBegun) throw error;
                return;
            }
            // [#30955] The file is complete and the response has ended: the
            // ledger's `export` row is written now, so its write can neither
            // delay nor alter the file the caller holds. A lost row is the
            // writer's to report (`plugin-audit`'s `data-export-audit.ts`),
            // loudly and once per cause.
            if (exportRun) {
                await recordDataExport(this, environmentId, req, {
                    ...exportRun,
                    truncated: exportTruncatedAtLimit(exportRun.rowCount, exportRun.limit, exportLastPage),
                    outcome: 'succeeded',
                });
            }
        },
        metadata: { summary, tags: ['data', 'export'] },
    });
    registerExport('GET', 'Streaming export of object rows (CSV, JSON, or XLSX)', (caller) => ({ req: caller }));
    registerExport(
        'POST',
        'Streaming export of object rows (CSV, JSON, or XLSX), its parameters in a JSON body',
        readExportRequestBody,
    );
}
