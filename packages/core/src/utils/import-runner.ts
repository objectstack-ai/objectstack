// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { coerceRow, defineOwnColumn, type CoerceContext, type ReferenceMaster, type RefResolver, type RefMatch } from './import-coerce.js';
import type { ExportFieldMeta } from './import-field-meta.js';
import type { HookContext } from '@objectstack/spec/data';
import { storedHookRow } from '../stored-hook-row.js';
import { createUnitResolver } from './import-unit-names.js';
import { renderOperationMessage, renderValidationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';
import { ImportDuplicates, type DuplicateCandidate, type DuplicateFinding, type DuplicateNote, type ImportUniqueKey } from './import-duplicates.js';
import {
  canServeApiOperation, isCompanyUnique, isUniqueDeclared, isVirtualSearchField, referenceTargetOf, resolveDisplayField,
  type DisplayNameObjectMeta, type DroppedFieldsEvent, type EnableLike, type SearchFieldMeta,
} from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { CreateDataRequest, FindDataRequest, GetMetaItemRequest, UpdateDataRequest, ValidateDataIssue, ValidateDataRequest, ValidateDataResponse } from '@objectstack/spec/api';
import { isMatchKeySets } from '@objectstack/spec/api';
import { askingOwnersOnce } from '../security/owner-read-answers.js';
import { isFederatedObject } from '../security/tenant-field.js';
import { bulkWrite, withTransientRetry, defaultIsTransientError, type BulkWriteRowResult } from './bulk-write.js';
import {
  holdsKeyValue, inexactKeyRefusal, keySetOf as keySetOfRow, matchKeySetsOf, matchScopeOf,
  multiValueMatchKeyRefusal, rowsSharingKey as rowsSharingKeyOf, withoutHeldKey, type MatchVerdict,
} from './match-key.js';
import {
  blankWithCompany, companiesAsFarAsKnown, companiesOfRows, findExistingIn, inCompany, loadMatchTarget, withCompany, withoutCompany, type MatchTarget,
} from './company-match-key.js';
import { CompanyReferences, NumberLookup, type HeldValue, type OpenRow } from './company-reference.js';
import { reportedCellError } from './reported-cell-error.js';
import { newRowIds } from './import-new-ids.js';

// The match-key refusal moved to `match-key.ts` with the rest of the shared
// match rule; re-exported here so this module's public surface is unchanged.
export { multiValueMatchKeyRefusal };
import { declaredUserMessage, storedWriteOf, isUniqueViolationError, isEngineDuplicateRecordEnvelope, mapDataError, sandboxBusinessMessage, isSandboxOrigin, isSandboxOwnFault, resolveThrownHttpError, UNDECLARED_HOOK_REFUSAL_CODE } from '@objectstack/types';

/**
 * import-runner — the shared row-processing core for bulk import.
 *
 * Both the synchronous `POST /data/:object/import` route and the asynchronous
 * import-job worker feed rows through {@link runImport}. Extracting the loop
 * keeps the two paths byte-for-byte identical in coercion, upsert matching, and
 * per-row reporting — the async worker only adds progress persistence and
 * cancellation on top.
 *
 * Rows resolved to a CREATE are batched through `p.createManyData` (the
 * engine's array-form `insert()` — one round-trip per batch, with transient
 * retry and per-row degradation on a logical/validation failure) instead of
 * one `p.createData` call per row — see framework#2678. A protocol that
 * doesn't implement `createManyData` falls back to the original per-row
 * `createData` path unchanged.
 *
 * ## A row whose key the database makes is sent once (#44981)
 *
 * A new row gets its id here, before the write, so that a retry after a lost
 * answer can ask by that id which rows were stored (#3173). An external table
 * whose key column is an identity, a `serial` or SQLite's
 * `INTEGER PRIMARY KEY` takes no such id. Its rows are sent without one, and
 * then nothing tells a stored row of ours from anybody else's: not the highest
 * key, and not the content, because a file may hold two equal rows.
 *
 * So such a row is sent once, alone, and never again. Alone, because after a
 * failed batch its rows could be sent singly only if the database surely
 * stored none of them. A row it refuses fails with the usual reason; a row it
 * never confirmed fails as `IMPORT_ROW_OUTCOME_UNKNOWN`, whose sentence says
 * that it may be stored. Rows that bring their own id are written before the
 * others of their batch, so the database's numbers may not follow the order of
 * the file.
 *
 * Every other new row gets the id a create would give it, which the driver makes
 * (`import-new-ids.ts`, #47314): the key column of an external table may be too
 * short for a UUID.
 *
 * ## The dry run asks; it does not predict (#4633 ruling D)
 *
 * A dry run's contract is that it reports the verdict the real write produces.
 * It used to keep that promise with a hand-copied mirror of a slice of the
 * engine's rules (`import-coerce.ts`), which structurally could not cover the
 * rest of the family — measured on a `Field.address`, where the dry run formed
 * no verdict at all and the write answered `VALIDATION_FAILED`.
 *
 * So the dry-run branch below calls {@link ImportProtocolLike.validateData}
 * (commit 18189983d) instead: the engine runs the same `validateRecord` /
 * `evaluateValidationRules` `insert()` runs, under this deployment's own
 * ADR-0104 posture, and persists nothing. Agreement is by construction rather
 * than by a copy kept in step by hand.
 *
 * [#47113] One refusal is not the engine's to preview: a unique key that is
 * taken, which only the database refuses. A row the engine accepts is therefore
 * looked up by the object's unique keys, as the caller (`import-duplicates.ts`).
 *
 * ## The row carries the write's drop report, on both halves (#20701)
 *
 * A caller-supplied value the engine LEGALLY strips (a `formula` column, a
 * static `readonly` one, a runtime-owned one) does not fail the row: the write
 * completes without it and the engine reports the strip as `droppedFields`
 * (`DroppedFieldsEventSchema`, "stripping is legitimate semantics, not an
 * error"). The create door relays that report; the import row used to answer
 * a bare `ok` / `created` on both halves, so a file whose formula column was
 * silently ignored read exactly like a file that wrote it. Each row now
 * carries the engine's own per-row report, copied verbatim by
 * {@link rowDrops} from whichever single-row channel the row's write answered
 * on:
 *
 *  - the dry run: `validateData`'s verdict for the row (`results[0]`);
 *  - a create through `insertManyData`: the row's own outcome;
 *  - a create through `createData` (the inline path, and `bulkWrite`'s
 *    per-row degradation) and an update through `updateData`: the response,
 *    which is one row's.
 *
 * ⛔ The import holds no list of non-writable types and never inspects a
 * `reason`: the engine's report is the only source, so a reason the engine
 * adds later reaches the row with no change here. A create batched through
 * `createManyData` answers only the batch-level union, which names no row
 * (its own docblock forbids resolving it to rows), so those rows carry no
 * key — an absent key does not prove nothing was dropped, as the spec's
 * describe says. An update-mode preview runs no primary-key strip and judges no
 * lock on a stored value the caller cannot read (the limits
 * `ValidateDataResponseSchema` states), so a matched row's dry run can name
 * fewer fields than its commit.
 *
 * ## A row that is stored counts as stored
 *
 * A write can answer an error although its row is in the store: an `after*` hook
 * left an answer the engine cannot give, and nothing took the write back. The
 * error says so ({@link storedNote}). Such a row is `created` or `updated`, and
 * carries the error's sentence and code as a note. It is never sent again, by a
 * retry or by the row-by-row pass after a failed batch, so a driver that takes a
 * second row under one id (the in-memory one) does not get it twice.
 *
 * It is in the undo log by its id. A row created alone, as one whose key the
 * database makes is, has the id of the record the engine stored
 * ({@link storedRecordOf}). A row of a batch has the id it was sent with,
 * because one error answers for the whole batch and names one of its records at
 * most. So where a `beforeInsert` hook of the app gave such a row another id,
 * the row names the id it was sent with, and an undo does not find the record.
 */

export type ImportAction = 'created' | 'updated' | 'skipped' | 'failed';

export interface ImportRowResult {
  row: number;
  ok: boolean;
  action: ImportAction;
  id?: string;
  field?: string;
  /** Why the row failed; on an `ok` row, the note that it is stored although its write answered an error. */
  error?: string;
  code?: string;
  /**
   * [#25582] Every cell error of a failed row, one element per failed cell in
   * column order, each `{ field, code, message }` (`ImportRowResultSchema.errors`),
   * plus `scope` on a `reference_out_of_scope` cell (the row's own columns the
   * lookup was resolved within, #36794) and `perCompany` on a
   * `reference_not_found` cell whose number has records but no certain company (#47075),
   * so one import names every bad cell instead of one per re-import. Filled
   * only from `coerceRow`'s cell errors, where `field` / `code` / `error` above
   * are element 0. ⛔ Never on a validate-verdict row or a refused write: their
   * `error` is not element 0's message, and the spec names cell errors as the
   * list's only source.
   */
  errors?: ValidateDataIssue[];
  /**
   * Findings that do not refuse the row: ADR-0104 value shapes a warn-first
   * deployment admits (#4633), where the write stores the row and logs the same
   * complaint; a blank a hook of the app may still fill (#44465), where the
   * write stores the row only if the hook fills it; and the hits of advisory
   * validation rules. Present on dry-run rows, which are `ok`; a real write has
   * no equivalent channel to report them on.
   */
  warnings?: ValidateDataIssue[];
  /**
   * Caller-supplied fields the engine legally stripped from THIS row (a
   * committed row) or would strip (a dry-run row), one event per reason, in
   * the engine's own shape and reason vocabulary. Only on an `ok` row, and
   * only when at least one field was dropped; `ok` and `action` are unchanged.
   * See "The row carries the write's drop report" above for each channel it
   * is read from, and where it cannot be.
   */
  droppedFields?: DroppedFieldsEvent[];
}

/** Running tallies handed to {@link RunImportOptions.onProgress}. */
export interface ImportProgress {
  processed: number;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
}

/**
 * Records exactly what a non-dry-run import changed, so the job can be undone:
 * created records are deleted, and updated records have the touched fields
 * restored to their pre-import values. Only the fields the import wrote are
 * captured (keyed to `before`), keeping the log precise and bounded.
 */
export interface ImportUndoLog {
  /** Ids of records this import created (delete to undo). */
  created: string[];
  /** Per updated record: the touched fields' values *before* the import. */
  updated: Array<{ id: string; before: Record<string, any> }>;
}

export interface ImportRunSummary extends ImportProgress {
  ok: number;
  results: ImportRowResult[];
  cancelled: boolean;
  /** Present only when `captureUndo` was set — the reversal instructions. */
  undoLog?: ImportUndoLog;
}

/**
 * The envelope `runImport` wraps every declared request in before dispatch: the
 * spec request type itself, plus the two server-side members the runner threads
 * onto it. Exported so an implementor can NAME what it receives.
 *
 * ⚠️ `rest-server.ts` declares a structurally identical local alias for the
 * door's own dispatch sites (`ServerScopedDataRequest`). The two are not
 * converged here because that file is held by a sibling change; the difference
 * is the `context` slot, which stays `any` on this side because that is what
 * this file's own members already spelled.
 */
export type ImportProtocolRequest<R> = R & { context?: any; environmentId?: string };

/**
 * Minimal protocol surface the runner needs (find / create / update).
 *
 * ⭐ [#16952] Every member states the request it is handed, and this
 * declaration is the ONLY place the dialect is stated. It used to be
 * `args: any` on all three required members, which is why the dialect ended up
 * written down in three places that no compiler reads — a prose comment and a
 * runtime read in `plugin-auth`'s hand-written implementor, and a local
 * parameter annotation in a test double. An implementor had nothing to compile
 * against and could only freeze on the spelling it happened to observe; when
 * #16638 moved the runner's literals to the canonical QueryAST, the frozen read
 * went `undefined` and its `?? {}` default degraded a duplicate probe into
 * match-everything, so an admin user import updated the WRONG user. Nothing
 * caught it, because the parameter was `any`.
 *
 * ⇒ Compiled against `FindDataRequest` / `CreateDataRequest` /
 * `UpdateDataRequest`, a wire alias (`$filter`, `$top`, …) is a compile error
 * in the IMPLEMENTOR rather than a payload no schema has seen. `QuerySchema`
 * declares `where` / `limit` / `offset` / `fields` / `orderBy` / `expand`; it
 * declares neither `$filter` nor `$top`, and declaring those at the HTTP door
 * is #16066's spec half, not this interface's business.
 *
 * ⛔ An implementor that annotates its own parameter `any` opts back out of all
 * of this — the annotation wins over the contextual type. Leave the parameter
 * unannotated and let this declaration type it.
 */
export interface ImportProtocolLike {
  findData(args: ImportProtocolRequest<FindDataRequest>): Promise<any>;
  createData(args: ImportProtocolRequest<CreateDataRequest>): Promise<any>;
  updateData(args: ImportProtocolRequest<UpdateDataRequest>): Promise<any>;
  /**
   * Optional bulk-create primitive. When present, `runImport` batches
   * CREATE-resolved rows through it instead of one `createData` call per
   * row — see framework#2678. Must resolve to `{ records: any[] }` with one
   * record per input row, in the same order.
   */
  createManyData?(args: ImportProtocolRequest<{ object: string; records: any[] }>): Promise<{ records: any[] }>;
  /**
   * Optional partial-success bulk create (framework#3172). When present it is
   * preferred over `createManyData`: one outcome per input row, in order — a
   * row that fails validation is a per-row verdict, so a bad row never forces
   * the whole-batch degradation that re-runs beforeInsert hooks on the good
   * rows.
   *
   * An `ok` outcome carries `droppedFields`, what the engine stripped from
   * THAT row, when anything was; the runner copies it onto the row (#20701).
   */
  insertManyData?(args: ImportProtocolRequest<{ object: string; records: any[] }>): Promise<{ outcomes: Array<{ ok: boolean; record?: any; error?: unknown; droppedFields?: DroppedFieldsEvent[] }> }>;
  /**
   * [#44981] Whether the database makes the key of a new row of `object`
   * (`IDataDriver.databaseMakesKey`). A protocol that omits it takes the
   * runner's own ids on every object.
   */
  databaseMakesKey?(args: ImportProtocolRequest<{ object: string }>): Promise<boolean>;
  /**
   * [#47314] New keys for `count` rows of `object`, as a create would make them
   * (`IDataDriver.makeKeys`). Where a protocol omits it or answers `undefined`,
   * the ids are UUIDs.
   */
  makeKeys?(args: ImportProtocolRequest<{ object: string; count: number }>): Promise<string[] | undefined>;
  /**
   * [#44091] The company a create of each of these rows would be given, by the
   * insert's own derivation, index-aligned; `null` for none. Asked only where
   * the match key is unique inside a company (`unique: 'company'`), to find the
   * record of the row's company. A protocol that omits it fails such rows: it
   * cannot say whose record a row means.
   */
  owningCompaniesOf?(args: ImportProtocolRequest<{ object: string; records: any[] }>): Promise<Array<string | null>>;
  /**
   * Validate-only (commit 18189983d — #4633 ruling D). The write path's verdict on a
   * candidate row, with nothing persisted. The dry run routes through THIS
   * rather than re-deriving a verdict of its own.
   *
   * Optional for the same reason it is optional on `DataProtocol`: it is
   * additive to a shipped contract. A protocol that omits it is not handed a
   * substitute — the runner does not fabricate a verdict from a copy of the
   * engine's rules, which is the defect this replaced. That is a capability
   * gate, not leniency, and it is the honest answer for a protocol whose write
   * is not the engine's write at all: plugin-auth's identity import creates
   * users through better-auth, so an engine-derived preview would report
   * findings ITS write never produces — a false alarm dressed as coverage.
   * Such a dry run reports coercion + create/update/skip resolution only.
   */
  validateData?(args: ImportProtocolRequest<ValidateDataRequest>): Promise<ValidateDataResponse>;
  /**
   * [#22739] The object-declaration read, the one the door's import template
   * and the connector pull already make. The reference resolution reads a
   * lookup TARGET's `enable` block through it ({@link servesReferenceTarget}),
   * and, from the same read, the target's title field and field map (#24981).
   * A protocol without it has no declaration to judge, and none is fabricated
   * for it; plugin-auth's identity import, whose reads run under the system
   * identity, carries it like every other caller (#22800).
   */
  getMetaItem?(request: GetMetaItemRequest): Promise<unknown>;
}

export interface RunImportOptions {
  /** Protocol/engine to read & write through. */
  p: ImportProtocolLike;
  objectName: string;
  environmentId?: string;
  /** Exec context threaded onto reads and (with automation toggle) writes. */
  context?: any;
  /** Already-mapped rows (source columns renamed to target fields). */
  rows: Array<Record<string, any>>;
  /** Field metadata for value coercion (name→id lookups, select codes, …). */
  metaMap: Map<string, ExportFieldMeta>;
  writeMode: 'insert' | 'update' | 'upsert';
  /**
   * One key set (`string[]`), or ordered key sets (`string[][]`): each row is
   * matched by the first set whose fields are all non-blank on it, and a row
   * blank on every set fails with `BLANK_MATCH_KEY` (`skipBlankMatchKey` is
   * not consulted for that form). One key set keeps its own blank handling.
   * In `update` / `upsert`, a row whose value for any of these fields is an
   * object or an array fails with `NON_SCALAR_MATCH_KEY` and is neither
   * matched nor created (ruling 7792937708 on #39764).
   */
  matchFields: string[] | string[][];
  /**
   * [#44912] The fields of the one key set a row may leave blank: the row is
   * then matched to a record where that field is empty too, instead of having
   * no key (a saved mapping's `blankKeyFields`). A row blank on every field of
   * the key still has none. Not read with ordered key sets, where a blank
   * field means the next set.
   */
  blankKeyFields?: string[];
  /**
   * Target fields written only when a row is created (`FieldMappingEntry.applyOn:
   * 'create'`): an update leaves them out of its patch, except the fields of
   * the key set the row was matched by.
   */
  createOnlyFields?: string[];
  /**
   * [#44091] The declaration of `objectName`, where the caller has read it. The
   * runner reads its own; this one says that the key is unique inside a company
   * only where that read fails.
   */
  declaration?: unknown;
  dryRun: boolean;
  runAutomations: boolean;
  /** #3479 / #3493 — treat rows as established historical facts. The write
   *  context carries `skipStateMachine` (mid-lifecycle values aren't rejected by
   *  the object's `state_machine` `initialStates`/`transitions`) AND
   *  `preserveAudit` (a supplied `updated_at`/`updated_by` and audit/business
   *  `readonly` fields are preserved rather than stamped-now / stripped).
   *  Optional here (runner default is off); `prepareImportRequest` always sets it. */
  treatAsHistorical?: boolean;
  trimWhitespace: boolean;
  nullValues?: string[];
  /** #22183 — keep a select / multiselect cell that matches no option. Each
   *  write carries the values its rows kept as `keptOptionValues` on the write
   *  context, the one signal the engine's option check admits them by. */
  createMissingOptions: boolean;
  skipBlankMatchKey: boolean;
  /**
   * Progress callback, invoked every {@link RunImportOptions.progressEvery}
   * processed rows and once at the end. May be async; the runner awaits it so a
   * DB write of progress completes before the next chunk.
   */
  onProgress?: (p: ImportProgress) => void | Promise<void>;
  /**
   * Rows between onProgress calls (default 200). Also the flush boundary for
   * buffered creates — a batch never grows past this before being written,
   * so progress numbers stay accurate at every reported checkpoint.
   */
  progressEvery?: number;
  /**
   * Cooperative cancellation. Checked at each progress boundary; when it returns
   * truthy the runner stops and returns `cancelled: true` with partial results.
   */
  shouldCancel?: () => boolean | Promise<boolean>;
  /**
   * When true (and not a dry run), accumulate an {@link ImportUndoLog} so the
   * import can be reverted later. Callers gate this on row count to bound the
   * stored snapshot size.
   */
  captureUndo?: boolean;
  /**
   * The {@link ImportUndoLog} to accumulate into when `captureUndo` is set, for
   * a caller that stores it while the import runs. Defaults to a fresh one.
   */
  undoLog?: ImportUndoLog;
  /**
   * Called with the ids of a batch of new records before any of them is
   * written, when `captureUndo` is set. A caller that stores them can undo a
   * batch whose answer it never saw. Not every id becomes a record: a refused
   * row creates none. An id the row itself supplied is not named: it may be the
   * id of a record that was there before the import, which an undo must not
   * delete. Nor is one the database makes, which nobody knows yet. `unnamed`
   * says that the batch holds such rows.
   */
  onBeforeCreate?: (ids: string[], unnamed: boolean) => void | Promise<void>;
  /**
   * Asked before each row, and before a batch of new records is written; `true`
   * ends the import there, as {@link shouldCancel} does at a progress boundary.
   * Synchronous, because it is asked so often: for a caller that knows, without
   * a read, that it may not write any more. New records not written yet are not
   * written, and have no result.
   */
  shouldStop?: () => boolean;
  /**
   * `II18nService.t`-compatible lookup so this runner's own messages (cell
   * coercion) resolve a deployment's `validation.field.*` overrides — the same
   * hook the engine gets (#3957). The locale itself rides `context.locale`.
   * Validation verdicts are rendered by the engine, on both halves, so they
   * need no hook here: the dry run's sentences come back already rendered
   * from `validateData` and the write's from `ValidationError`.
   */
  translate?: ValidationMessageTranslator;
}

/**
 * [#44981] The codes of a write whose answer never came: a dropped or timed-out
 * socket, the drivers' own names for one (mysql2, tedious, node-oracledb), and
 * a server that ended the session (PostgreSQL classes 08 and 57P0x, Oracle).
 */
const ANSWER_MISSING_CODES = /^(?:ECONN\w+|EPIPE|ETIMEDOUT|ETIMEOUT|ESOCKET|EHOSTUNREACH|ENETUNREACH|PROTOCOL_CONNECTION_LOST|08\w{3}|57P0[1-3]|NJS-5\d\d|ORA-0?31(?:13|14|35))$/i;
/** node-oracledb and Oracle, where the code is only in the text. */
const ORACLE_ANSWER_MISSING = /\b(?:NJS-5\d\d|ORA-0?31(?:13|14|35))\b/;

/**
 * [#44981] Did a write fail without the database's answer, so that the row may
 * be stored all the same? A lost connection or a timeout says so. A refusal the
 * create door recognises (any 4xx) is an answer, whatever words are in it.
 *
 * Only the driver's code and the database's own words are read. knex puts the
 * statement and its bound values before them (`<statement> - <diagnostic>`),
 * and a row that says "duplicate entry" or "timeout" itself must not decide
 * what happened to it. The cut is at the last ` - `, so of a diagnostic that
 * holds one itself only the end is read.
 */
export function isAnswerMissing(err: unknown, objectName: string): boolean {
  // The engine reads a duplicate, or a required field left empty, off the whole
  // message, the row's words included. Its envelope keeps the driver's error as `cause`.
  const envelope = err as { code?: unknown; cause?: unknown } | null | undefined;
  const refusal = envelope?.code === 'DUPLICATE_RECORD' || envelope?.code === 'VALIDATION_FAILED';
  const fault = (refusal && envelope?.cause) || err;
  if (typeof fault !== 'object' || fault === null) return false; // no driver throws a bare value
  const { code, message } = fault as { code?: unknown; message?: unknown };
  if (typeof code === 'string' && ANSWER_MISSING_CODES.test(code)) return true;
  const text = String(message ?? '');
  const diagnostic = looksLikeSql(text) ? text.slice(text.lastIndexOf(' - ') + 1) : text;
  if (mapDataError(Object.create(fault, { message: { value: diagnostic } }), objectName).status < 500) return false;
  return ORACLE_ANSWER_MISSING.test(diagnostic) || defaultIsTransientError({ message: diagnostic });
}

/** Extracts a created/updated record's id regardless of which response shape the protocol returned. */
export function extractRecordId(rec: any): string | undefined {
  const id = rec?.id ?? rec?.record?.id;
  return id != null ? String(id) : undefined;
}

/** Does this text begin with a SQL statement? (leaked driver query builder output) */
function looksLikeSql(text: string): boolean {
  return /^\s*(insert|update|delete|select|with|replace)\s/i.test(text);
}

/** Strip a `table.column` (or quoted) constraint target down to a bare column name. */
function bareColumn(raw: string): string {
  const col = raw.trim().replace(/[`"']/g, '');
  const dot = col.lastIndexOf('.');
  return dot >= 0 ? col.slice(dot + 1) : col;
}

/**
 * The sentence used when the row conflicts and no field LABEL is in hand
 * (#6544, #26867). Deliberately the same wording `mapDataError` puts in the 409
 * `UNIQUE_VIOLATION` body, so the importer and the API say one thing about one
 * condition rather than two.
 */
const UNNAMED_CONFLICT = 'A record with this value already exists.';

/**
 * Turn a raw write error into a message safe to hand back to the importer.
 *
 * Driver / query-builder errors (knex et al.) embed the *entire* failing SQL
 * statement in `err.message` — e.g. ``insert into `sys_user` (...) values
 * (...) - UNIQUE constraint failed: sys_user.phone_number``. Surfacing that
 * verbatim is both unreadable and an information disclosure of the schema
 * (framework#3566). This maps the common constraint failures to human wording
 * and, as a backstop, never lets a raw SQL statement escape to the client.
 *
 * The unique-violation verdict and the conflicting column both come from
 * `@objectstack/types` (#6544). This site used to carry its own three-dialect
 * regex chain — one of the four private vocabularies #6250 inventoried, which
 * between them disagreed about MySQL. Two consequences of adopting the shared
 * pair, both intended:
 *
 *  - the verdict widens: a conflict recognised only by a channel the old chain
 *    did not read (Postgres' bare constraint name, for one) now gets conflict
 *    wording instead of falling through to the SQL backstop; and
 *  - the *naming* narrows: `uniqueViolationColumn` refuses to answer with an
 *    index name, so **MySQL rows no longer name a column** — they used to name
 *    the index (`for key 'idx_email_unique'`) as if it were one, pointing the
 *    user at a field that does not exist. See that function's doc comment.
 *
 * [#26867] A unique conflict no longer names the column here at all. What the
 * driver's text names is the column — the field's API KEY — and this function
 * holds only that text, never the object's schema, so it has no label to name
 * the field by; the end user's sentence names a field only by its label (the
 * create door's, adopted whole by {@link toFailedResult} from the engine's
 * envelope). The row's `field` keeps the API key for programs.
 */
export function sanitizeRowError(raw: unknown): string {
  const msg = typeof raw === 'string' ? raw.trim() : '';
  if (!msg) return 'Row failed';

  // UNIQUE — the generic sentence: the column the driver names is an API key,
  // not a label, so it is not the end user's word for the field.
  if (isUniqueViolationError(msg)) return UNNAMED_CONFLICT;

  // NOT NULL — a required value is missing.
  const notNull = /not null constraint failed:\s*([^\s,)]+)/i.exec(msg);
  if (notNull) return `${bareColumn(notNull[1])} is required.`;

  // Backstop: anything that still reads as a SQL statement must not reach the
  // client. Prefer the driver's trailing reason (after `... - <reason>`) when
  // it is itself not SQL; otherwise fall back to a generic message.
  if (looksLikeSql(msg)) {
    const sep = msg.lastIndexOf(' - ');
    const reason = sep >= 0 ? msg.slice(sep + 3).trim() : '';
    if (reason && !looksLikeSql(reason)) return reason.slice(0, 300);
    return 'The database rejected this row (a value may be invalid or already in use).';
  }

  return msg.slice(0, 300);
}

/**
 * A row report built from a write failure.
 *
 * When the failure is the engine's `ValidationError` it carries `fields[]` —
 * the same `{ field, code, message }` triple `validateData` reports — and the
 * row report is built from it rather than from the wrapper. Two reasons, and
 * the second is the load-bearing one (#4633):
 *
 *  1. It names the offending COLUMN, which is what an import UI highlights. A
 *     bare `VALIDATION_FAILED` with no `field` made the caller re-read the
 *     sentence to find out which cell to fix.
 *  2. It is the same shape the dry run now reports, so the two halves agree
 *     on `field` and `code`, not merely on "this row failed". Before, a
 *     `min: 0` violation was `min_value` on the dry run and `VALIDATION_FAILED`
 *     on the write — an agreement gap hidden inside a report that looked right.
 *
 * `code` therefore speaks one vocabulary across the whole row report: the
 * field-level catalog (ADR-0114) that `coerceRow`'s cell failures already use.
 *
 * ## One wire spelling for a unique-constraint refusal (commit 65846bc46)
 *
 * The engine answers a driver's unique violation with its `DuplicateRecordError`
 * envelope (`code: 'DUPLICATE_RECORD'`, `status: 409`, the driver's error on
 * `cause`), and this report used to relay that code verbatim — while the
 * WHOLE-REQUEST failure on the very same `POST /data/:object/import` answered
 * `UNIQUE_VIOLATION` through `mapDataError`. Maintainer ruling (2026-09-03,
 * commit 65846bc46): one wire spelling on every route. So the engine's envelope is mapped
 * to `UNIQUE_VIOLATION` here, by the same predicate the whole-request arm uses
 * ({@link isEngineDuplicateRecordEnvelope}: registered code AND class name),
 * before the producer's own code is read. A field-level finding still wins
 * (the envelope carries none), and a producer that merely SPEAKS the registered
 * `DUPLICATE_RECORD` without being the engine's class keeps its own code, as it
 * does at the door. The engine's thrown identity is unchanged; only the row's
 * wire spelling moves.
 *
 * ## The column comes from the envelope's own `field` when no finding names one
 *
 * Not every refusal is a `ValidationError`. The engine's declared-field door
 * throws the ADR-0112 envelope `INVALID_FIELD` / 400 with the column in its
 * `field` member and the bare names in `fields` — strings, not findings — and
 * `DuplicateRecordError` carries `field` when the dialect named the column.
 * Reading `field` only off a finding left those rows naming no column, while
 * `POST /data/:object` answered the same key with `field` set. Since
 * `engine.validate` runs that door too, an unknown column now fails the dry
 * run and the commit alike, and both rows name it. A finding still wins, as
 * it does for `code`; an entry of `fields` that is not an object is not a
 * finding.
 *
 * ## A column the create door judges gets the create door's answer (#20701)
 *
 * A write can also fail in the DRIVER on a column: the object declares a
 * field whose column the table does not have, because metadata and the
 * physical schema drifted apart. The engine's declared-field door passes the
 * key, since the field is declared, and the driver refuses it in its own words
 * (SQLite `table X has no column named c` on insert, `no such column: c` on
 * update). `POST /data/:object` classifies that error through `mapDataError`'s
 * driver-string branch into `400 INVALID_FIELD`, with `field` and a sentence
 * that names the drift and its fix. The row used to relay the driver's code
 * (`SQLITE_ERROR`) and its text instead. So the error is classified here by
 * the same mapper, for the same object, and when the door's verdict is
 * `INVALID_FIELD` the row carries the door's `code`, `field` and sentence. The
 * commit and the async job's rows both come through this function. An
 * undeclared key reads as before: the door relays the engine's own envelope,
 * in the engine's own words.
 *
 * ## A NOT NULL refusal and a unique conflict get the create door's answer too (#20701)
 *
 * The same mapper classifies two more write failures, and the row takes those
 * verdicts as well ({@link adoptDoorVerdict}):
 *
 *  - **A driver's NOT NULL refusal.** A field declared `storage: { notNull:
 *    true }` and not `required` passes the record validator (ADR-0113), and
 *    the driver refuses the missing value in its own dialect (SQLite
 *    `SQLITE_CONSTRAINT_NOTNULL`, Postgres `23502`, MySQL
 *    `ER_BAD_NULL_ERROR`). The row used to relay that dialect code on the wire
 *    `code`, with no `field`; ADR-0112's vocabulary has no room for it. The
 *    door answers `VALIDATION_FAILED` with a `required` finding for the
 *    field, and the row renders the door's finding the way it renders the
 *    engine's own: `code: 'required'` and `field`, with the door's sentence.
 *    That is the row a metadata-`required` field already gets.
 *  - **A unique conflict.** For the engine's envelope the row already said
 *    `UNIQUE_VIOLATION` and named the column; it now carries the door's
 *    sentence as well, where it carried the engine's (which the door ships as
 *    `developerMessage`, a key the row does not have). A driver's unique
 *    refusal that reaches this function without the envelope gets the same
 *    answer, where the row used to relay its dialect code.
 *
 * Nothing from the door's body beyond `code`, `field` and the sentence reaches
 * the row: the door's `hint`, `object` and `developerMessage` are not keys of
 * `ImportRowResultSchema`. A finding on the thrown error still wins over the
 * door, as it does for `code` above.
 *
 * ## A sandboxed hook's refusal reads in the hook's words (#22694)
 *
 * A QuickJS hook body that refuses a row throws a `SandboxError` whose
 * `.message` is the `hook '<name>' threw: Error: <sentence>` debug wrapper,
 * written for the server log, and whose `.innerMessage` is the sentence the
 * author addressed to the caller. The row used to be built from `.message`,
 * so an import answered the wrapper where `POST /data/:object`, `/createMany`
 * and every other door answer the sentence. The sentence is read through
 * {@link sandboxBusinessMessage}, the one read those doors make (#11588) —
 * ⛔ never a pattern-strip of the wrapper off `.message`, which would also
 * rewrite a plain error whose own text happens to contain `threw:`.
 *
 * The sentence is taken whole, as the create door answers it, and is NOT
 * passed through {@link sanitizeRowError}. That function cleans DRIVER text,
 * and an author's sentence fed to it is paraphrased: one that opens with an
 * SQL verb ("Update the cost centre first.") reads as a leaked statement and
 * comes back as the generic database sentence. A `code` the body declared
 * still rides, read from the error as it always was.
 *
 * ## A sandboxed body the door answers as a fault reads as that fault (#22718)
 *
 * Two sandboxed failures are not refusals, and the create door withholds
 * their text: a body that CRASHED (`TypeError: boom`, which
 * {@link sandboxBusinessMessage} declines) answers `500 INTERNAL_ERROR`, and a
 * refusal that declared a 5xx status answers that status with its prose
 * withheld. The row used to relay both: the crash as the wrapper through
 * {@link sanitizeRowError}, the declared 5xx as the body's prose. So for a
 * sandboxed error the door answers with a 5xx, the row's text is the door's
 * own sentence. Which errors are faults and what their sentence is are both
 * `mapDataError`'s verdict, ⛔ never a second withholding rule here. The row's
 * `code` is unchanged, so it still reads as a failed row with a fault code.
 * Every other error keeps its row text: driver text is still cleaned by
 * {@link sanitizeRowError}, which is the import's own reading of it.
 *
 * ## The sandbox's own fault reads as that fault too (#22741)
 *
 * The runner also raises `SandboxError`s of its own: the CPU budget, the
 * wall-clock ceiling, a denied capability, a failed install or marshal. They
 * carry no `innerMessage`, so the rule above, keyed on a sandbox origin, did not
 * see them, and the row relayed `.message` (`hook '<name>' exceeded CPU budget
 * of …`) where the create door answers `Internal server error`. The row
 * recognises them by `isSandboxOwnFault`, read off the producer, and the same
 * rule applies: a sandboxed error the door answers with a 5xx takes the door's
 * sentence. ⛔ Still not "every door 5xx": a driver error is neither a sandbox
 * origin nor a sandbox fault, and its row keeps {@link sanitizeRowError}'s text.
 *
 * ## An undeclared hook abort is `HOOK_ABORTED`, as on every other write door (#29978)
 *
 * A sandboxed body's free-text refusal that declared no code answers
 * {@link UNDECLARED_HOOK_REFUSAL_CODE} on `/data`, `/createMany`, `/batch` and
 * the per-object batch row. This row said `IMPORT_ROW_FAILED`, so an import
 * client branching on `code` could not tell a business rule's refusal from any
 * other failed row. {@link isUndeclaredHookAbort} now picks that code where
 * the row had none of its own: a finding's code and a code the body declared
 * still win, and every other failure keeps `IMPORT_ROW_FAILED`. The row's
 * sentence is unchanged; it was already the hook's.
 *
 * ## A refusal the platform declared reads in its own words (#44369)
 *
 * The engine's own refusals open with the verb of the write ("Insert on
 * 'erp_item' was REFUSED: 'unit' holds 'pcs', which is not a unit code …"), so
 * {@link sanitizeRowError} took them for a leaked statement and the row said
 * the database had rejected it, where the create door and the dry run both
 * answer the sentence. Whether a text is a driver's is now decided by what the
 * error DECLARED ({@link declaredRefusalSentence}), and only a text nothing
 * vouches for is cleaned. An author's validation message, which a
 * `ValidationError` carries, is such a sentence too.
 *
 * ## A sentence written for the person comes first (#44692)
 *
 * A refusal can carry two texts: a `message` for the developer
 * (`[Security] Field write denied: not permitted to edit [unit_cost] on …`)
 * and a `userMessage` for the person who made the write, with the field's
 * label in their language. Every other door answers both; a row has one text
 * and a person reads it, so the row takes `userMessage` whenever the producer
 * wrote one, through {@link declaredUserMessage}, the one read those doors
 * make. It wins over every rule above, the withheld fault included: the doors
 * carry it on a 5xx too, since its producer wrote it for exactly this reader.
 * The row's `code` and `field` are unchanged.
 */
export function toFailedResult(rowNo: number, err: unknown, objectName: string): ImportRowResult {
  const e = err as { code?: unknown; message?: unknown; fields?: unknown; field?: unknown } | null | undefined;
  const first = firstFinding(e?.fields);
  const door = mapDataError(err, objectName);
  const forPeople = declaredUserMessage(err);
  if (first === undefined) {
    const adopted = adoptDoorVerdict(rowNo, door.body);
    if (adopted !== undefined) return forPeople === undefined ? adopted : { ...adopted, error: forPeople };
  }
  const thrownCode = isEngineDuplicateRecordEnvelope(e) ? 'UNIQUE_VIOLATION' : e?.code;
  const code = first?.code ?? thrownCode ?? (isUndeclaredHookAbort(err) ? UNDECLARED_HOOK_REFUSAL_CODE : 'IMPORT_ROW_FAILED');
  const field = first?.field != null && first.field !== '' ? first.field : e?.field;
  const sandboxed = isSandboxOrigin(err) || isSandboxOwnFault(err);
  const sandboxFault = sandboxed && door.status >= 500 ? String(door.body.error) : undefined;
  const message = forPeople ?? sandboxFault ?? sandboxBusinessMessage(err) ?? declaredRefusalSentence(err) ?? sanitizeRowError(e?.message);
  return {
    row: rowNo, ok: false, action: 'failed', error: message, code: String(code),
    ...(field != null && field !== '' ? { field: String(field) } : {}),
  };
}

/**
 * The note on a row that is stored although its write answered an error: an
 * `after*` hook left an answer the engine cannot give (`storedWriteOf`). The row
 * counts as `created` or `updated` and is never sent again. Its `error` is the
 * sentence the create door answers for the same write, and its `code` that
 * door's code. `undefined` for every other error, a refusal of a write to
 * another object among them: of that write this row says nothing.
 */
function storedNote(err: unknown, objectName: string): Pick<ImportRowResult, 'code' | 'error'> | undefined {
  if (storedWriteOf(err)?.object !== objectName) return undefined;
  const door = mapDataError(err, objectName).body;
  return { code: String(door.code), error: declaredUserMessage(err) ?? String(door.error) };
}

/**
 * The record that a create of ONE row stored although it answered `err`: the row
 * as the engine kept it before the first hook, which holds the id the database
 * made. Not for a batch, whose one error is about one of its rows.
 */
function storedRecordOf(err: unknown): unknown {
  const write = storedWriteOf(err);
  return write && storedHookRow(write as HookContext).result;
}

/**
 * [#44369] The sentence of a refusal its producer addressed to the caller, or
 * `undefined` when nothing vouches for the text and it must be cleaned.
 *
 * Both halves of the ADR-0112 envelope are asked for, read through the shared
 * `resolveThrownHttpError`: a declared 4xx, and a `code` the vocabulary holds
 * (`declaredCode` equals `code` only for a registered one). ⛔ Never the status
 * alone: a remote service's client puts the HTTP status it was answered on the
 * error beside that service's own text (`driver-odata`'s `ODataRequestError`,
 * libSQL's `HttpServerError`), with no code. A dialect code (`SQLITE_ERROR`,
 * `42P01`) is not in the vocabulary, and a declared 5xx is a fault whose prose
 * every door withholds.
 *
 * The sentence is taken whole, as the dry run's finding carries it, so the
 * preview and the commit of one row read alike.
 */
function declaredRefusalSentence(err: unknown): string | undefined {
  const { declaredStatus, declaredCode, code, message } = resolveThrownHttpError(err);
  if (declaredStatus === undefined || declaredStatus < 400 || declaredStatus >= 500) return undefined;
  if (declaredCode === undefined || declaredCode !== code) return undefined;
  return message.trim() === '' ? undefined : message;
}

/**
 * [#29978] Is this row failure a hook ABORT that declared no code?
 *
 * Asked of `resolveThrownHttpError`, which declares
 * {@link UNDECLARED_HOOK_REFUSAL_CODE} and answers it for exactly that throw:
 * a sandboxed body's business refusal ({@link sandboxBusinessMessage}
 * answered), no `code` spelled, served at a 4xx. The fallback is `400`, the
 * status the data doors serve an undeclared sandbox refusal at, so a refusal
 * that declared no status resolves into the 4xx band, and one that declared a
 * 5xx stays a fault. This is the test the per-object batch row's
 * `toRowApiError` (`@objectstack/metadata-protocol`) restates; that package
 * sits above this one, so the resolver is the shared judge both reach.
 * ⛔ Never a second reading of `innerMessage`, `code` or the status here.
 */
function isUndeclaredHookAbort(err: unknown): boolean {
  return resolveThrownHttpError(err, 400).code === UNDECLARED_HOOK_REFUSAL_CODE;
}

/** The head of a `fields` list when it is a finding (an object); a bare name or an empty list is none. */
function firstFinding(fields: unknown): { field?: unknown; code?: unknown } | undefined {
  const head: unknown = Array.isArray(fields) ? fields[0] : undefined;
  return head !== null && typeof head === 'object' ? (head as { field?: unknown; code?: unknown }) : undefined;
}

/**
 * The create door's verdicts an import row takes whole (#20701). The gate is
 * on the door's VERDICT, never on the error: which arm fired, which `field` it
 * named and the sentence are all `mapDataError`'s, and the import derives none
 * of them. See {@link toFailedResult} for each verdict.
 */
const ADOPTED_DOOR_VERDICTS: ReadonlySet<string> = new Set(['INVALID_FIELD', 'UNIQUE_VIOLATION', 'VALIDATION_FAILED']);

/**
 * The row for a door verdict in {@link ADOPTED_DOOR_VERDICTS}, or `undefined`
 * when the row keeps its own answer. The door's finding wins over its
 * top-level `code`, the rule the row applies to the engine's findings. A
 * `VALIDATION_FAILED` that carries no finding is not taken: it names no field,
 * and the door's only source for one is the thrown error, which the row reads
 * itself.
 */
function adoptDoorVerdict(rowNo: number, door: Record<string, unknown>): ImportRowResult | undefined {
  if (typeof door.code !== 'string' || !ADOPTED_DOOR_VERDICTS.has(door.code)) return undefined;
  const finding = firstFinding(door.fields);
  if (door.code === 'VALIDATION_FAILED' && finding === undefined) return undefined;
  const code = typeof finding?.code === 'string' && finding.code !== '' ? finding.code : door.code;
  const field = typeof finding?.field === 'string' && finding.field !== '' ? finding.field : door.field;
  return {
    row: rowNo, ok: false, action: 'failed', error: String(door.error), code,
    ...(typeof field === 'string' && field !== '' ? { field } : {}),
  };
}

/**
 * The row's `droppedFields`, copied from the engine's report for that one row
 * (#20701): a spread that adds the key when the report names at least one
 * event, and nothing otherwise. The events are taken verbatim — no reason is
 * read, mapped or filtered here, so the row speaks the engine's vocabulary,
 * whatever arms it has.
 */
export function rowDrops(events: readonly DroppedFieldsEvent[] | undefined): { droppedFields?: DroppedFieldsEvent[] } {
  return Array.isArray(events) && events.length > 0 ? { droppedFields: [...events] } : {};
}

/**
 * The `droppedFields` a single-record write answered with. `createData` and
 * `updateData` are typed `any` on {@link ImportProtocolLike}; the key read is
 * the one `CreateDataResponseSchema` / `UpdateDataResponseSchema` declare, and
 * the response is one row's, so the report is that row's.
 */
export function responseDrops(res: unknown): readonly DroppedFieldsEvent[] | undefined {
  return (res as { droppedFields?: DroppedFieldsEvent[] } | null | undefined)?.droppedFields;
}

/**
 * [#22739] The operation a reference cell's TARGET object is judged as, by the
 * spec's one exposure decision: `list`. Matching a cell is a predicate read
 * over the target (`findData` with `where: { <field>: <cell> }`), the runtime
 * `find` the spec maps to `list` (`DATA_ACTION_TO_API_OPERATION`), and the read
 * `GET /data/{target}?<field>=<cell>` performs. `get` would serve a name match
 * on an object that refuses exactly that read.
 */
const REFERENCE_TARGET_OPERATION = 'list';

/**
 * [#22739] May the reference resolution read `target` to match a cell?
 *
 * The import door judges the ADDRESSED object; matching a lookup cell reads a
 * SECOND object nobody addressed, so a match stored the target's id and a miss
 * answered `reference_not_found`, even for a target every data route refuses:
 * a presence oracle. Asked of the target's own `enable` block, it takes no
 * caller. A refused target answers as a target the caller cannot read, which
 * is measured: every cell, matching or not, `reference_not_found`, and nothing
 * is read. A declaration that cannot be read withholds too (fail-closed).
 *
 * [#24981] A withheld target answers `null`. A served one answers what the
 * resolution reads off the SAME declaration ({@link ServedReferenceTarget}),
 * so the title costs no second read: still one read per target per import.
 */
async function servesReferenceTarget(p: ImportProtocolLike, target: string): Promise<ServedReferenceTarget | null> {
  if (typeof p.getMetaItem !== 'function') return {};
  let item: ReferenceTargetDeclaration | undefined;
  try {
    const found = (await p.getMetaItem({ type: 'object', name: target })) as { item?: ReferenceTargetDeclaration } | undefined;
    item = found?.item;
  } catch {
    return null;
  }
  if (!canServeApiOperation(item?.enable, REFERENCE_TARGET_OPERATION)) return null;
  if (!item || typeof item !== 'object') return {};
  const fields = item.fields as ServedReferenceTarget['fields'];
  return {
    titleField: resolveDisplayField(item),
    fields,
    uniqueFields: Object.keys(fields ?? {}).filter((f) => isUniqueReferenceField(fields?.[f])),
    companyFields: Object.keys(fields ?? {}).filter((f) => isCompanyUnique(fields?.[f]?.unique) && !isVirtualSearchField(fields?.[f])),
    masters: mastersOf(fields),
  };
}

/**
 * [#33523] The `master_detail` fields of a lookup target's declaration, each
 * with the master object the spec's one arbiter `referenceTargetOf` names. A
 * field whose master cannot be read is left out: it scopes nothing.
 */
function mastersOf(fields: ServedReferenceTarget['fields']): ReferenceMaster[] {
  const out: ReferenceMaster[] = [];
  for (const [field, def] of Object.entries(fields ?? {})) {
    if (!def || typeof def !== 'object' || def.type !== 'master_detail') continue;
    const carrier = (def as { reference?: unknown }).reference;
    if (carrier != null && typeof carrier !== 'string') continue;
    let reference: string | undefined;
    try {
      reference = referenceTargetOf(def);
    } catch {
      continue;
    }
    if (reference) out.push({ field, reference });
  }
  return out;
}

/**
 * The scope an update or upsert import's match lookup is narrowed by: the
 * shared rule (`matchScopeOf` in `match-key.ts`, which says why and how)
 * applied to the target's declaration as the protocol serves it. No
 * organization in the context, no `getMetaItem`, or a read that fails, and
 * the lookup is the key alone, as before.
 */
export async function loadMatchScope(
  p: ImportProtocolLike,
  objectName: string,
  context: { tenantId?: unknown } | undefined,
): Promise<{ field: string; organization: string } | null> {
  const tenantId = context?.tenantId;
  if (typeof tenantId !== 'string' || tenantId === '') return null;
  if (typeof p.getMetaItem !== 'function') return null;
  let item: unknown;
  try {
    item = ((await p.getMetaItem({ type: 'object', name: objectName })) as { item?: unknown } | undefined)?.item;
  } catch {
    return null;
  }
  return matchScopeOf(item, context);
}

/**
 * [#46593] Whether a row of `objectName` must bring its own id: an external
 * object that declares `id` required, and not `readonly`, which is the platform's
 * to write (the validator's `callerOwesId` reads it the same way). An import then makes none up, so the
 * engine refuses a row without one by the field's name. A declaration that
 * cannot be read is a "no", as before.
 */
export async function importRowOwesId(p: Pick<ImportProtocolLike, 'getMetaItem'>, objectName: string): Promise<boolean> {
  try {
    const item = ((await p.getMetaItem?.({ type: 'object', name: objectName })) as { item?: { fields?: { id?: { required?: unknown; readonly?: unknown } } } } | undefined)?.item;
    const id = item?.fields?.id;
    return id?.required === true && id.readonly !== true && isFederatedObject(item);
  } catch {
    return false;
  }
}

/**
 * [#27947] Does this target field name at most one record, so a cell holding
 * its value identifies the record? Yes when its `unique` declares a constraint
 * for the organization or the installation (`true`, `'organization'`,
 * `'global'`). Not when it is `'company'`: each company may hold the value
 * once, so the value alone names a record per company. Such a field is asked
 * after these, within the company of the row ([#47053] `company-reference.ts`);
 * one that is a name of the target keeps its place among the names ([#47083]).
 * Yes too for an `autonumber` that omits `unique`: the spec makes that field
 * `unique: 'organization'` by contract (`FieldSchema`'s autonumber default),
 * and the default is applied here too in case the declaration was read
 * unparsed. An autonumber that writes `unique: false` has opted out (a
 * display-only ordinal) and is not an identifier.
 */
function isUniqueReferenceField(meta: ReferenceTargetFieldMeta | undefined): boolean {
  if (!meta) return false;
  if (isUniqueDeclared(meta.unique)) return !isCompanyUnique(meta.unique);
  return meta.type === 'autonumber' && meta.unique === undefined;
}

/** The slice of a lookup target's field declaration the reference resolution reads. */
type ReferenceTargetFieldMeta = SearchFieldMeta & { unique?: unknown };

/** The slice of a lookup target's declaration the reference resolution reads. */
type ReferenceTargetDeclaration = DisplayNameObjectMeta & { enable?: EnableLike | null };

/**
 * [#24981] What a served lookup target tells the reference resolution, read off
 * its declaration by {@link servesReferenceTarget}.
 */
interface ServedReferenceTarget {
  /**
   * The field that titles a record of the target: ADR-0079's
   * `resolveDisplayField`, the one rule the list export writes a lookup cell
   * by (`withReferenceTitleFields` in `@objectstack/rest`), so a cell the export
   * wrote is asked by the field it was written from. `undefined` when the
   * declaration resolves none, or no declaration was read.
   */
  titleField?: string;
  /**
   * The target's declared field map. It is read for two questions: which
   * candidate fields are virtual ({@link isVirtualSearchField}), because a
   * `where` over a virtual field is refused by the engine's filter seam, and
   * which are unique ({@link ServedReferenceTarget.uniqueFields}).
   */
  fields?: Readonly<Record<string, ReferenceTargetFieldMeta | undefined>>;
  /**
   * [#27947] The target's unique fields ({@link isUniqueReferenceField}), in
   * declared order: the last candidates a cell is asked by, so an export file
   * written before a record's title changed still resolves by its autonumber.
   */
  uniqueFields?: readonly string[];
  /** [#47053] The target's fields that are unique inside a company only, in declared order. */
  companyFields?: readonly string[];
  /**
   * [#33523] The target's `master_detail` fields and the master each points
   * at: a cell naming a detail is resolved within the master the same row
   * sets (`referenceScopeSources` in `import-coerce.ts`).
   */
  masters?: readonly ReferenceMaster[];
}

/** Upper bound on rows in one createManyData batch (framework#2678 suggests 100-500). */
const MAX_CREATE_BATCH_SIZE = 200;

/** The object an organization's own units live in (ADR-0158 U3), and how many of its rows one read asks for. */
const ORGANIZATION_UNIT_OBJECT = 'sys_unit';
const ORGANIZATION_UNIT_PAGE = 500;

/** The rows of a `findData` answer, whichever envelope it came in. */
export const findRows = (r: any): any[] =>
  Array.isArray(r?.records) ? r.records
    : Array.isArray(r?.data) ? r.data
      : Array.isArray(r?.rows) ? r.rows
        : Array.isArray(r) ? r : [];

/**
 * [#44370] The `sys_unit` rows of the organization an import's rows are stored
 * under, read as the caller. `undefined` when they are not known: the context
 * names no such organization, the host has no readable declaration of the
 * object, or the caller may not read it. An import then reads no unit name and
 * no symbol, only codes. Any other failure of the read is thrown. The rows may
 * leave out a unit, or its code, that the caller's rights withhold: whether a
 * cell is a code of the organization is {@link isImportOrganizationUnitCode}'s.
 *
 * The one answer to "does this caller's import read unit names": the import
 * asks it, and so does the import template, which offers a name only then.
 */
export async function readImportOrganizationUnits(
  p: ImportProtocolLike,
  opts: { context?: { tenantId?: unknown }; environmentId?: string },
): Promise<Array<Record<string, any>> | undefined> {
  const { context, environmentId } = opts;
  const units: Array<Record<string, any>> = [];
  try {
    const scope = await loadMatchScope(p, ORGANIZATION_UNIT_OBJECT, context);
    if (!scope) return undefined;
    for (;;) {
      const page = findRows(await p.findData({
        object: ORGANIZATION_UNIT_OBJECT,
        query: {
          object: ORGANIZATION_UNIT_OBJECT,
          fields: ['id', 'code', 'label', 'dimension', 'retired'],
          where: { [scope.field]: scope.organization },
          orderBy: [{ field: 'id', order: 'asc' }],
          limit: ORGANIZATION_UNIT_PAGE,
          offset: units.length,
        },
        ...(environmentId ? { environmentId } : {}),
        ...(context ? { context } : {}),
      }));
      units.push(...page);
      if (page.length < ORGANIZATION_UNIT_PAGE) return units;
    }
  } catch (e) {
    const { code, status, statusCode } = (e ?? {}) as { code?: unknown; status?: unknown; statusCode?: unknown };
    if (code === 'PERMISSION_DENIED' || status === 403 || statusCode === 403) return undefined;
    throw e;
  }
}

/**
 * [#44370] Is `cell` the code of a unit of the organization an import's rows
 * are stored under? Asked as the engine asks it when it admits a code on a write
 * (`organizationUnitRowsOf` in `@objectstack/objectql`): that one organization,
 * the code alone, and not narrowed by the caller's own read rights, which
 * decide the names an import reads and never what a code is.
 */
async function isImportOrganizationUnitCode(
  p: ImportProtocolLike,
  opts: { context?: { tenantId?: unknown }; environmentId?: string },
  cell: string,
): Promise<boolean> {
  const scope = await loadMatchScope(p, ORGANIZATION_UNIT_OBJECT, opts.context);
  if (!scope) return false;
  const rows = findRows(await p.findData({
    object: ORGANIZATION_UNIT_OBJECT,
    query: {
      object: ORGANIZATION_UNIT_OBJECT,
      fields: ['code'],
      where: { [scope.field]: scope.organization, code: { $in: [cell] } },
      limit: 1,
    },
    ...(opts.environmentId ? { environmentId: opts.environmentId } : {}),
    context: { isSystem: true, tenantId: scope.organization },
  }));
  return rows.length > 0;
}

/**
 * Yield one macrotask so the host's event loop can service pending I/O.
 * With a synchronous storage driver (better-sqlite3 and the wasm fallback)
 * every `await` in the row loop resolves as a microtask, so a large import
 * otherwise monopolizes the event loop for its whole duration: HTTP cancel
 * and progress requests sit unserviced, and the cooperative `shouldCancel`
 * flag has nobody able to set it (framework#2824).
 */
export const yieldToEventLoop = (): Promise<void> =>
  new Promise<void>((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });

/**
 * [#36794] Whether a scoped lookup read was refused because its scope names a
 * target field the caller cannot read: the field-predicate guard's
 * `PermissionDeniedError` (`details.reason: 'field_predicate_denied'`, the one
 * reason every such guard answers) naming at least one scope field. Read off
 * the error's declared `details`, never its message.
 */
function isScopeFieldDenial(e: unknown, scope: Readonly<Record<string, unknown>>): boolean {
  const details = (e as { details?: { reason?: unknown; fields?: unknown } } | null)?.details;
  if (details?.reason !== 'field_predicate_denied' || !Array.isArray(details.fields)) return false;
  return details.fields.some((f) => typeof f === 'string' && Object.prototype.hasOwnProperty.call(scope, f));
}

/**
 * [#36794] Whether a scoped lookup read was refused because its scope names a
 * target field the engine cannot filter by (a `formula`): the filter seam's
 * refusal (`code: 'INVALID_FIELD'`, the code both filter doors declare) naming
 * at least one scope field in its `fields`. Read off the error's declared
 * properties, never its message, so any other refusal of the read (no read
 * grant on the target, a driver fault) is not taken for this one.
 */
function isScopeFilterRefusal(e: unknown, scope: Readonly<Record<string, unknown>>): boolean {
  const err = e as { code?: unknown; fields?: unknown; details?: { fields?: unknown } } | null;
  if (err?.code !== 'INVALID_FIELD') return false;
  const fields = Array.isArray(err.fields) ? err.fields : Array.isArray(err.details?.fields) ? err.details!.fields : [];
  return (fields as unknown[]).some((f) => typeof f === 'string' && Object.prototype.hasOwnProperty.call(scope, f));
}

/**
 * The server-scoped envelope for an import's own `findData` calls. [#16638] Its parameter
 * is TYPED: as `any`, `$filter` / `$top` wire spellings cost no diagnostic at the call site.
 * ⛔ The type still admits those aliases, for the callers of the HTTP door. What keeps them
 * out of the imports' own reads is the census in `rest-server-canonical-query-ast.test.ts`.
 */
export const importReadRequest = (
  request: FindDataRequest,
  { environmentId, context }: Pick<RunImportOptions, 'environmentId' | 'context'>,
) => ({
  ...request,
  ...(environmentId ? { environmentId } : {}),
  ...(context ? { context } : {}),
});

/** What {@link createImportCoercion} reads and reports with: the same members of {@link RunImportOptions}. */
export interface ImportCoercionOptions
  extends Pick<RunImportOptions, 'p' | 'environmentId' | 'context' | 'trimWhitespace' | 'nullValues' | 'createMissingOptions' | 'translate'> {
  /**
   * Asked when a reference matched nothing: writes what is held back of that object. `true`: look again.
   * With `holding`, only where a row that is held back has that value in one of these fields.
   */
  onMiss?: (referenceObject: string, holding?: HeldValue) => Promise<boolean>;
}

/**
 * How one import reads its cells: as the caller, with each lookup value asked once. One context
 * for all its `coerceRow` calls, so the key a row is grouped by is the value its coercion produces.
 * [#47053] A number that is unique inside a company is not resolved by it: `numbers` is what
 * {@link CompanyReferences} looks one up with, once it knows the company of the row.
 */
export function createImportCoercion(opts: ImportCoercionOptions): CoerceContext & { numbers: NumberLookup } {
  const { p, environmentId, context, trimWhitespace, nullValues, createMissingOptions, translate, onMiss } = opts;
  const findArgsBase = (request: FindDataRequest) => importReadRequest(request, { environmentId, context });

  // Reference resolver: name/email/id → referenced record id. Cached per
  // (object, display) so a name repeated across rows costs one query. The
  // target's exposure is asked first, once per target per import (#22739).
  const refCache = new Map<string, RefMatch>();
  // [#47053] What a row that is read before its turn found. It joins `refCache` when a row
  // asks for it in its turn, and is forgotten with every write.
  const early = new Map<string, RefMatch>();
  const servedTargets = new Map<string, Promise<ServedReferenceTarget | null>>();
  const servedTarget = (referenceObject: string): Promise<ServedReferenceTarget | null> => {
    let served = servedTargets.get(referenceObject);
    if (!served) servedTargets.set(referenceObject, served = servesReferenceTarget(p, referenceObject));
    return served;
  };
  /** The fields a cell is looked up by, in order. */
  const candidatesOf = (target: ServedReferenceTarget, meta: ExportFieldMeta, scope?: Readonly<Record<string, unknown>>): string[] => {
    // Try an exact id first (authoritative + unique when the user pasted an id),
    // then the configured display field, then the target's own title field
    // (#24981: ADR-0079's rule, the field the list export writes the cell by),
    // then the usual human identifiers, then the target's unique fields in
    // declared order (#27947: an autonumber included, so a cell naming the
    // record by its number resolves after a title change). De-dupe so a field
    // isn't queried twice.
    // The first candidate field to match wins; if that field matches >1 record
    // we stop and report ambiguity rather than silently linking the first.
    //
    // A candidate the target declares VIRTUAL (a `formula`) is never asked: the
    // engine's filter seam (`assertFilterIsMaterializable`) refuses every
    // `where` over one, judged by this same spec predicate, so its query could
    // only answer a refusal the catch below reads as "field absent". Skipping
    // it changes no verdict. A formula title therefore matches no cell here;
    // whether and how one should is the open half of #24981.
    return [...new Set([
      'id',
      ...(meta.displayField ? [meta.displayField] : []),
      ...(target.titleField ? [target.titleField] : []),
      'name', 'title', 'label', 'full_name', 'email', 'username',
      ...(target.uniqueFields ?? []),
    ])].filter((f) => !isVirtualSearchField(target.fields?.[f]))
      // A field the scope already fixes is no candidate: it cannot equal both.
      .filter((f) => !scope || !Object.prototype.hasOwnProperty.call(scope, f));
  };
  type Scope = Parameters<RefResolver>[3];
  const cacheKeysOf = (referenceObject: string, display: string, meta: ExportFieldMeta, scope: Scope) => {
    // [#33523] A scoped lookup is a different question from the unscoped one:
    // the same name can be one record under one master and none under another.
    const cacheKey = scope
      ? `${referenceObject}::${display}::${JSON.stringify(Object.entries(scope).sort(([a], [b]) => a.localeCompare(b)))}`
      : `${referenceObject}::${display}`;
    return { cacheKey, earlyKey: `${meta.displayField ?? ''}::${cacheKey}` };
  };
  /** The answer that is known already; one that was found early is kept from the first row that has its turn. */
  const keptAnswer = (referenceObject: string, display: string, meta: ExportFieldMeta, scope: Scope, ahead: boolean): RefMatch | undefined => {
    const { cacheKey, earlyKey } = cacheKeysOf(referenceObject, display, meta, scope);
    const found = early.get(earlyKey);
    if (found && !ahead && !refCache.has(cacheKey)) refCache.set(cacheKey, found);
    return refCache.get(cacheKey) ?? found;
  };
  const resolve = async (referenceObject: string, display: string, meta: ExportFieldMeta, scope: Scope, ahead: boolean): Promise<RefMatch> => {
    const target = await servedTarget(referenceObject);
    if (!target) return {};
    const { cacheKey, earlyKey } = cacheKeysOf(referenceObject, display, meta, scope);
    const cached = keptAnswer(referenceObject, display, meta, scope, ahead);
    if (cached) return cached;
    const candidates = candidatesOf(target, meta, scope);
    const lookup = async (): Promise<RefMatch> => {
      let match: RefMatch = {};
      // [#36794] Whether any candidate read ran to an answer, and whether a read
      // was refused because the scope names a target field the engine cannot
      // filter by (a formula). A scoped lookup none of whose reads answered, and
      // at least one of whose refusals said so, never asked its question.
      let asked = false;
      let scopeUnfilterable = false;
      for (const f of candidates) {
        try {
          const r = await p.findData(findArgsBase({
            object: referenceObject,
            // [#33523] The scope (the row's own master) narrows every
            // candidate, so a tie and a miss are judged inside it. It is only
            // more conditions on the same read, run as the same caller.
            query: { object: referenceObject, where: { [f]: display, ...(scope ?? {}) }, limit: 2 },
          }));
          asked = true;
          const recs = findRows(r);
          if (recs.length === 0) continue;
          // [#47083] A name that is unique inside a company only does not say by itself which
          // company's record is meant, also where the caller reads one: `numbers` asks for the row's.
          if (recs.length > 1 || target.companyFields?.includes(f)) { match = { ambiguous: true, matchedField: f }; break; }
          if (recs[0]?.id != null) { match = { id: String(recs[0].id), matchedField: f }; break; }
        } catch (e) {
          // [#36794] A scope naming a target field the caller cannot read is
          // refused by the field-predicate guard, so this miss says nothing
          // about where the value lives: report it as such, never as a record
          // that lives under another parent.
          if (scope && isScopeFieldDenial(e, scope)) { match = { scopeDenied: true }; break; }
          if (scope && isScopeFilterRefusal(e, scope)) scopeUnfilterable = true;
          /* field absent on target object — try the next candidate */
        }
      }
      // Any other refusal (no read grant on the target, a driver fault, a scope
      // cell the field's type cannot take) keeps the plain sentence: nothing says
      // the scope column was the cause. [#37717] It is still a lookup that asked
      // nothing, so it is marked as one and never probed without the scope.
      if (scope && !asked && !match.scopeDenied) {
        match = scopeUnfilterable ? { scopeUnqueryable: true } : { scopeUnanswered: true };
      }
      return match;
    };
    let match = await lookup();
    // A miss may just mean the referenced row is still buffered as a pending
    // create — the same-file "later row references an earlier CREATE" case that
    // the batched-create rework regressed. Flush the buffer and retry the
    // lookup once: the buffered rows are all EARLIER than this one (resolveRef
    // runs mid row-loop), so the flush is safe and, once drained, a no-op.
    // Only a reference to THIS object can be satisfied from the buffer, so we
    // don't flush for a miss on some other object (framework#3148): the
    // caller's `onMiss` says whether it wrote anything.
    if (!ahead && !match.id && !match.ambiguous && await onMiss?.(referenceObject)) match = await lookup();
    // Cache only a definitive verdict. A bare miss ({}) is deliberately NOT
    // cached: the referenced row may be created by a later flush, and a
    // negative-cache entry would pin the miss forever (the pre-fix regression).
    if (match.id != null || match.ambiguous) (ahead ? early.set(earlyKey, match) : refCache.set(cacheKey, match));
    return match;
  };
  const resolveRef: RefResolver = (referenceObject, display, meta, scope) => resolve(referenceObject, display, meta, scope, false);

  return {
    numbers: new NumberLookup({
      find: async (object, query, as) => findRows(await p.findData(importReadRequest({ object, query: { object, ...query } }, { environmentId, context: as }))),
      context, resolveRef, onMiss, early,
      resolveAhead: (object, display, meta, scope) => resolve(object, display, meta, scope, true),
      kept: keptAnswer,
      // One read for all of them, less the usual identifiers this target does not declare: those would have it
      // refused. A read that is refused all the same says nothing, so they are asked one by one again.
      mayBeWider: async (object, display, meta, scope) => {
        const target = await servedTarget(object);
        if (!target) return false;
        const $or = candidatesOf(target, meta, scope).filter((f) => f === 'id' || f === meta.displayField || target.fields?.[f]).map((f) => ({ [f]: display }));
        return p.findData(findArgsBase({ object, query: { object, where: { ...(scope ?? {}), $or }, limit: 1 } }))
          .then((found) => findRows(found).length > 0, () => true);
      },
      companyFieldsOf: async (object) => (await servedTarget(object))?.companyFields ?? [],
    }),
    trimWhitespace, nullValues, createMissingOptions, resolveRef,
    // [#33523] A target the caller may not read answers no masters, as it
    // answers no records.
    referenceMasters: async (referenceObject) => (await servedTarget(referenceObject))?.masters ?? [],
    resolveUnit: createUnitResolver({
      locale: context?.locale,
      translate,
      readOrganizationUnits: () => readImportOrganizationUnits(p, { context, environmentId }),
      isOrganizationCode: (cell) => isImportOrganizationUnitCode(p, { context, environmentId }, cell),
    }),
    // Cell-coercion failures land in the same row report as the engine's
    // validation errors, so they speak the same language (#3957).
    locale: context?.locale, translate,
    // [#8485] The clock an offset-free datetime cell is read in: the SAME value
    // the export renders cells in (#8373). Absent ⇒ UTC, as the export writes.
    timezone: typeof context?.timezone === 'string' && context.timezone
      ? String(context.timezone) : undefined,
  };
}

/** The context an import writes under: the caller's, and what the import's two control flags take off it. */
export const importWriteContext = (
  { context, runAutomations, treatAsHistorical }: Pick<RunImportOptions, 'context' | 'runAutomations' | 'treatAsHistorical'>,
) => ({
  ...(context ?? {}),
  skipAutomations: !runAutomations,
  // #3479 / #3493 — a "historical" import carries curated established facts:
  //   - skipStateMachine: the engine skips the state_machine rule (initialStates
  //     on insert, transitions on update) so mid-lifecycle rows aren't rejected;
  //   - preserveAudit: the ORIGINAL timeline is kept — a supplied
  //     updated_at/updated_by survives (not stamped now), and the audit/business
  //     readonly fields survive the upsert-update readonly strip.
  // Default off: a normal import walks the FSM and auto-stamps as usual.
  ...(treatAsHistorical ? { skipStateMachine: true, preserveAudit: true } : {}),
});

export function runImport(opts: RunImportOptions): Promise<ImportRunSummary> {
  // [#48372] A file mostly names the same few owners: each is asked about once.
  return askingOwnersOnce(() => runImportRows(opts));
}

/** The body of {@link runImport}. */
async function runImportRows(opts: RunImportOptions): Promise<ImportRunSummary> {
  const {
    p, objectName, environmentId, context, rows, metaMap, translate: messageTranslator,
    writeMode, matchFields, dryRun, runAutomations, treatAsHistorical,
    trimWhitespace, nullValues, createMissingOptions, skipBlankMatchKey,
    onProgress, shouldCancel, captureUndo, onBeforeCreate, shouldStop, createOnlyFields,
  } = opts;
  // One key set is the one-element case of ordered key sets, except for a row
  // blank on it: only the ordered form reports that row as an error.
  const blankKeyIsRowError = isMatchKeySets(matchFields);
  const keySets: string[][] = matchKeySetsOf(matchFields);
  const blankKeyFields: readonly string[] = blankKeyIsRowError ? [] : opts.blankKeyFields ?? [];
  const createOnly = new Set(createOnlyFields ?? []);
  // The patch an update writes: the row minus its create-only columns, and minus
  // the key it was found by where the record holds that value ({@link withoutHeldKey}).
  // Nor does it write the company of a record it was found in (#44091).
  const updatePatch = (data: Record<string, any>, keySet: readonly string[], target: Record<string, any>): Record<string, any> => {
    const held = matchTarget?.isCompanyKey(keySet) ? withoutCompany(data) : data;
    const patch = withoutHeldKey(held, keySet, target, (f) => metaMap.get(f)?.type);
    for (const k of createOnly) if (!keySet.includes(k)) delete patch[k];
    return patch;
  };
  const collectUndo = !!captureUndo && !dryRun;
  const undoLog: ImportUndoLog = opts.undoLog ?? { created: [], updated: [] };
  // Snapshot only the fields the import touched, so undo restores exactly what
  // changed. A field absent before the import is recorded as null → undo clears
  // it. Never captured on dry runs (nothing was written).
  const captureBefore = (before: Record<string, any>, written: Record<string, any>): Record<string, any> => {
    const snap: Record<string, any> = {};
    for (const k of Object.keys(written)) snap[k] = before[k] ?? null;
    return snap;
  };
  const progressEvery = Math.max(1, opts.progressEvery ?? 200);

  const findArgsBase = (request: FindDataRequest) => importReadRequest(request, { environmentId, context });

  // Locate an existing record for update/upsert by matchFields: the shared
  // rule (`match-key.ts`), read through this import's own `findData`, as the
  // caller. Answers the record or a sentinel ('non_scalar', 'blank', 'inexact',
  // 'none', 'ambiguous') and the key set the row was matched by.
  const keySetOf = (data: Record<string, any>): string[] | undefined => keySetOfRow(keySets, data, blankKeyFields);
  // The organization the match lookup is scoped to, and which keys are unique
  // inside a company only: read from the target's declaration once per import.
  let matchTarget: MatchTarget | undefined;
  /**
   * [#44091] The company of each row, `null` for none, as a create of the row
   * would be given it: filled for the whole file by {@link rowsSharingKey}. A row
   * that is missing here (its lookup names an earlier row of the file) is asked
   * for by itself.
   */
  const rowCompanies: Array<string | null | undefined> = [];
  /**
   * [#44091] The row that went on to write each record ({@link findExistingIn}'s
   * `names`), kept where a key of this import is unique inside a company.
   */
  let writtenBy: Map<string, number> | undefined;
  /** Has an earlier row written it? One still waiting for its batch is written, or previewed, now. */
  const isWritten = async (names: readonly string[]): Promise<boolean> => {
    for (const name of writtenBy ? names : []) {
      const at = writtenBy!.get(name);
      if (at === undefined) continue;
      if (results[at] === undefined) { await flushPendingPreviews(); await flushPendingCreates(); }
      if (results[at]?.ok) return true;
    }
    return false;
  };
  const findExisting = async (
    i: number,
    data: Record<string, any>,
    inexactFields: readonly string[],
  ): ReturnType<typeof findExistingIn> => {
    const keySet = keySetOf(data);
    const target = keySet ? (matchTarget ??= await loadMatchTarget(opts, keySets)) : undefined;
    const company = !keySet || !target!.isCompanyKey(keySet) ? undefined
      : rowCompanies[i] !== undefined ? rowCompanies[i] : (await companiesOfRows(opts, [data], writeCtx))[0];
    return findExistingIn(company, {
      keySets,
      data,
      inexactFields,
      blankKeyFields,
      scope: target?.scope ?? null,
      read: async (where, limit) => findRows(await p.findData(findArgsBase({
        object: objectName,
        query: { object: objectName, where, limit },
      }))),
    });
  };

  // One coercion context for every `coerceRow` call, so the key a row is
  // grouped by below is the value its own coercion produces. A miss on this
  // object may name a record that is still buffered as a pending create.
  // [#47218] The dry run judges its held-back creates at the same point, so a
  // later update finds the same unique values taken. It writes nothing, so
  // there is no reason to look again.
  const coerceCtx = createImportCoercion({
    p, environmentId, context, trimWhitespace, nullValues, createMissingOptions, translate: messageTranslator,
    onMiss: async (referenceObject, holding) => {
      const held = dryRun ? pendingPreviews : pendingCreates;
      if (referenceObject !== objectName || held.length === 0) return false;
      if (holding && !held.some(({ data }) => holding.fields.some((f) => data[f] != null && String(data[f]) === holding.value))) return false;
      if (dryRun) { await flushPendingPreviews(); return false; }
      await flushPendingCreates();
      return true;
    },
  });

  /** A field's LABEL, or its API name where the field has none. */
  const fieldLabel = (f: string): string => metaMap.get(f)?.label?.trim() || f;
  /**
   * The sentence a {@link rowsSharingKey} row is refused with, in the importing
   * principal's locale through the same catalog and override hook as the cell
   * failures beside it (`validation.field.import_duplicate_match_key`). The
   * key set is named by field LABEL, the API name only where a field has none,
   * as the cell failures name their column; the row numbers are kept. The API
   * names ride along as `{{field}}` for a deployment override that wants them;
   * no built-in sentence prints them.
   */
  const duplicateMatchKeyMessage = (rowNos: readonly number[], keySet: readonly string[]): string =>
    renderValidationMessage(
      {
        messageKey: 'import_duplicate_match_key',
        label: keySet.map(fieldLabel).join(' + '),
        field: keySet.join(' + '),
        params: { rows: rowNos.join(', ') },
      },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );
  /**
   * [#44091] The sentence of a row whose record an earlier row of the import has
   * written: that one stays written, so this row alone is refused.
   */
  const alreadyWrittenMessage = (keySet: readonly string[]): string =>
    renderValidationMessage(
      { messageKey: 'import_match_key_already_written', label: keySet.map(fieldLabel).join(' + '), field: keySet.join(' + ') },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );
  /**
   * The importer's two other ROW refusals, read the same way as
   * {@link duplicateMatchKeyMessage}: a row blank on every ordered key set
   * (`validation.field.import_blank_match_key`, the sets by label, a set's
   * fields joined with ` + ` and the sets with `; `), and a match key naming a
   * field that holds a list or a structured value
   * (`validation.field.import_multi_value_match_key`, those fields by label,
   * joined with `, `). `{{field}}` carries the same names as API names. The
   * locale and the override hook are the caller's: a caller that passes no
   * `context.locale` reads English, and one that passes no `translate` gets no
   * deployment override (the connector and datasource pulls pass neither).
   */
  const blankMatchKeyMessage = (sets: readonly (readonly string[])[]): string =>
    renderValidationMessage(
      {
        messageKey: 'import_blank_match_key',
        label: sets.map((set) => set.map(fieldLabel).join(' + ')).join('; '),
        field: sets.map((set) => set.join(' + ')).join('; '),
      },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );
  const multiValueMatchKeyMessage = (fields: readonly string[]): string =>
    renderValidationMessage(
      { messageKey: 'import_multi_value_match_key', label: fields.map(fieldLabel).join(', '), field: fields.join(', ') },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );
  /**
   * [#39764 R-c, ruling 7792937708] The ROW refusal for a row whose value for
   * a match key field is an object or an array (`NON_SCALAR_MATCH_KEY`), read
   * the same way: `validation.field.import_non_scalar_match_key`, those fields
   * by LABEL joined with `, ` in `{{label}}`, their API names in `{{field}}`.
   */
  const nonScalarMatchKeyMessage = (fields: readonly string[]): string =>
    renderValidationMessage(
      { messageKey: 'import_non_scalar_match_key', label: fields.map(fieldLabel).join(', '), field: fields.join(', ') },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );
  /**
   * [#42994] The ROW refusal for a row whose match key lost its digits to a
   * number (`INEXACT_MATCH_KEY`), read and filled as its sibling above. Which
   * of the two sentences, and the fields it names, is {@link inexactKeyRefusal}'s.
   */
  const inexactMatchKeyMessage = ({ messageKey, fields }: ReturnType<typeof inexactKeyRefusal>): string =>
    renderValidationMessage(
      { messageKey, label: fields.map(fieldLabel).join(', '), field: fields.join(', ') },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );
  /**
   * The ROW refusal for a row whose match key finds more than one stored
   * record (`AMBIGUOUS_MATCH`), read the same way as its siblings above:
   * `validation.field.import_ambiguous_match`, the key set the row was matched
   * by in `{{label}}` (field LABELS joined with ` + `) and its API names in
   * `{{field}}`. Like the siblings, it names no object.
   */
  const ambiguousMatchMessage = (keySet: readonly string[]): string =>
    renderValidationMessage(
      { messageKey: 'import_ambiguous_match', label: keySet.map(fieldLabel).join(' + '), field: keySet.join(' + ') },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );

  /** [#44981] The sentence of a row the database never confirmed (`validation.field.import_outcome_unknown`), read as its siblings above are. */
  const outcomeUnknownMessage = (): string =>
    renderValidationMessage({ messageKey: 'import_outcome_unknown', label: fieldLabel('id'), field: 'id' }, { locale: coerceCtx.locale, translate: coerceCtx.translate });

  /**
   * [#26133] The rows of this import that share a match key, each mapped to
   * the row numbers carrying that key and the key set it was read by. Asked
   * once, before any row is written: every row of a shared key then fails with
   * `DUPLICATE_MATCH_KEY` and none of them is written, on a dry run as on the
   * write. Writing one of them would leave the rest to update it (a silent
   * merge that hides which spreadsheet row was right) or, for a key no stored
   * record carries yet, to create a second record that every later run
   * answers `AMBIGUOUS_MATCH` for. Judged the same on every object, a unique
   * index over the key included: the duplicate is a fact about the file, and
   * the runner keeps no copy of the engine's uniqueness rules.
   *
   * A key is the key set a row is matched by ({@link keySetOf}) plus the
   * values the matcher queries with, i.e. its COERCED key columns: `ISO 14001`
   * (an option label) and `ISO14001` (its value) coerce to one option value,
   * so they are one key. A row whose key columns fail coercion, or that is
   * blank on every key set or whose number key was rounded (`inexactNumbers`),
   * has no key here; its own row report answers as before. Insert mode matches
   * nothing, so it has no keys.
   *
   * [#44091] Where the key is unique inside a company, the row's company is a
   * part of it: one number in two companies is two records. The whole row is
   * read then, because its lookups say which company it is of. A row with a
   * lookup that cannot be read has no key here.
   */
  const rowsSharingKey = async (): Promise<Map<number, { rowNos: number[]; keySet: string[] }>> => {
    if (writeMode === 'insert') return new Map();
    const keyColumns = [...new Set(keySets.flat())];
    const { isCompanyKey } = matchTarget ??= await loadMatchTarget(opts, keySets);
    const companyKeySets = withCompany(keySets, isCompanyKey);
    const readsCompany = keySets.some(isCompanyKey);
    if (readsCompany) writtenBy = new Map();
    const decides = (f: string): boolean => keyColumns.includes(f) || (readsCompany && metaMap.get(f)?.reference !== undefined);
    const keyed: Array<Record<string, unknown> | undefined> = keysRead = rows.map(() => undefined);
    const inexact: string[][] = [];
    let waiting: number[] = [];
    // Many rows are asked for in one call: what they name in common is read once.
    const askCompanies = async (): Promise<void> => {
      const asked = waiting;
      waiting = [];
      const companies = await companiesAsFarAsKnown(opts, asked.map((i) => keyed[i]!), writeCtx);
      for (const [k, i] of asked.entries()) {
        // One that is refused alone says so in its own pass.
        const company = companies[k];
        rowCompanies[i] = company;
        keyed[i] = company === undefined ? undefined : inCompany(keyed[i]!, company);
      }
    };
    const keep = (i: number, coerced: Awaited<ReturnType<typeof coerceRow>>): void => {
      inexact[i] = coerced.inexactNumbers;
      const keySet = coerced.errors.some((e) => decides(e.field)) ? undefined : keySetOf(coerced.data);
      if (!keySet) return;
      keyed[i] = coerced.data;
      if (isCompanyKey(keySet)) waiting.push(i);
    };
    // [#47053] A key that names a record by a number of each company is read in the company of its row.
    let numbered: Array<{ i: number; own: OpenRow }> = [];
    const readNumbered = async (): Promise<void> => {
      const asked = numbered;
      numbered = [];
      const found = await readAhead(asked.map(({ i }) => i));
      for (const { i, own } of asked) {
        own.company = found.get(i)?.company;
        try { keep(i, own.company ? await references.close(own, { ahead: true }) : own.read); } catch { /* the row's own pass reports the throw */ }
      }
    };
    for (let i = 0; i < rows.length; i++) {
      const cells: Record<string, any> = {};
      for (const f of readsCompany ? Object.keys(rows[i]) : keyColumns) if (Object.prototype.hasOwnProperty.call(rows[i], f)) defineOwnColumn(cells, f, rows[i][f]);
      try {
        // The whole row is the scope source: a key column naming a detail is
        // resolved within the row's master as the row's own pass does, one
        // level deep (a master column outside the keys resolves unscoped).
        const own = readsNumbers ? await references.open(cells, rows[i]) : undefined;
        if (own && own.waiting.size > 0) numbered.push({ i, own });
        else keep(i, own?.read ?? await coerceRow(cells, metaMap, coerceCtx, rows[i]));
      } catch { /* the row's own pass reports the throw */ }
      if (numbered.length >= MAX_CREATE_BATCH_SIZE) await readNumbered();
      if (waiting.length >= MAX_CREATE_BATCH_SIZE) await askCompanies();
      if ((i + 1) % progressEvery === 0) await yieldToEventLoop();
    }
    await readNumbered();
    await askCompanies();
    const shared = rowsSharingKeyOf(keyed, companyKeySets, inexact, readsCompany ? blankWithCompany(blankKeyFields) : blankKeyFields);
    // A refusal names the author's key.
    return new Map([...shared].map(([i, found]) => [i, { ...found, keySet: keySets[companyKeySets.indexOf(found.keySet)]! }]));
  };

  let sharingKey: Awaited<ReturnType<typeof rowsSharingKey>> = new Map();
  /** What each row's key was read as by it. */
  let keysRead: Array<Record<string, unknown> | undefined> = [];

  const writeCtx = importWriteContext({ context, runAutomations, treatAsHistorical });

  // [#47053] The cells that name a record by a number that is unique inside a company.
  const references = new CompanyReferences(opts, coerceCtx, coerceCtx.numbers, metaMap, writeCtx);
  let readsNumbers = false;
  /**
   * The rows read before their turn, to ask for the companies of many at once:
   * those whose key needs it when the keys are compared, any other in a run that
   * starts at the first row that needs its company. It holds for a row that
   * still reads the same in its turn ({@link CompanyReferences.areAlike}). One
   * whose company was not known is not here, and is asked for in its turn.
   */
  const readBefore = new Map<number, OpenRow>();
  let readUpTo = 0;
  const readAhead = async (which: readonly number[], inTurn: ReadonlyArray<{ i: number; row: OpenRow }> = []): Promise<ReadonlyMap<number, OpenRow>> => {
    const waiting = [...inTurn];
    for (const i of which) {
      try {
        const row = await references.open(rows[i], rows[i], { ahead: true });
        if (row.waiting.size > 0) waiting.push({ i, row });
      } catch { /* the row's own pass reports the throw */ }
    }
    await references.settle(waiting.map(({ row }) => row));
    for (const { i, row } of waiting) if (row.company?.company !== undefined) readBefore.set(i, row);
    return readBefore;
  };
  /** Coerce every cell of row `i`. `found` is the lookup of its stored record, where that had to come first. */
  const readRow = async (i: number): Promise<Awaited<ReturnType<typeof coerceRow>> & { found?: Awaited<ReturnType<typeof findExistingIn>> }> => {
    if (!readsNumbers) return coerceRow(rows[i], metaMap, coerceCtx);
    const row = await references.open(rows[i]);
    const before = readBefore.get(i);
    const outOfDate = before !== undefined && !references.areAlike(before, row);
    if (outOfDate) { readBefore.delete(i); rowCompanies[i] = undefined; }
    const read = row.waiting.size === 0 ? row.read : await readNumbers(i, row);
    // Its key may be another now than the one the rows were compared by: then it shares none of them.
    const shared = sharingKey.get(i);
    const keyText = (data: Record<string, unknown> | undefined) => JSON.stringify(shared!.keySet.map((f) => data?.[f] ?? null));
    if (shared && ((outOfDate && writtenBy) || keyText(read.data) !== keyText(keysRead[i]))) {
      sharingKey.delete(i);
      shared.rowNos.splice(shared.rowNos.indexOf(i + 1), 1);
    }
    return read;
  };
  /** The rest of {@link readRow} for a row with such numbers: its company, then the numbers in it. */
  const readNumbers = async (i: number, row: OpenRow): ReturnType<typeof readRow> => {
    const found = writeMode === 'insert' ? undefined : await references.matchBeforeNumbers(row, {
      sets: keySets, blankKeyFields, isCompanyKey: async () => (matchTarget ??= await loadMatchTarget(opts, keySets)).isCompanyKey,
    }, (data) => findExisting(i, data, row.read.inexactNumbers));
    row.company ??= readBefore.get(i)?.company;
    if (!row.company) {
      // With it the rows to the end of the batch its creates are written in: a write makes the rest of a run stale.
      const from = Math.max(i + 1, readUpTo);
      readUpTo = Math.max(readUpTo, Math.min(rows.length, i - (i % MAX_CREATE_BATCH_SIZE) + MAX_CREATE_BATCH_SIZE));
      await readAhead(Array.from({ length: readUpTo - from }, (_, k) => from + k), [{ i, row }]);
    }
    return { ...await references.close(row), ...(found ? { found } : {}) };
  };

  /**
   * [#22183] The write context for rows whose coercion KEPT option values
   * (`createMissingOptions`): {@link writeCtx} plus exactly those values, per
   * field, as `keptOptionValues` — the declared signal the engine's option
   * check admits them by, on that write only. A batch write carries the union
   * of its rows' values, because one call carries one context. Rows that kept
   * nothing (every row, when the option is off) get `writeCtx` itself, so a
   * normal import's writes are unchanged.
   */
  const writeCtxFor = (kept: ReadonlyArray<Record<string, string[]> | undefined>) => {
    const union: NonNullable<ExecutionContext['keptOptionValues']> = {};
    for (const rowKept of kept) {
      if (!rowKept) continue;
      for (const [field, values] of Object.entries(rowKept)) {
        const into = Object.prototype.hasOwnProperty.call(union, field) ? union[field] : (union[field] = []);
        for (const v of values) if (!into.includes(v)) into.push(v);
      }
    }
    return Object.keys(union).length > 0 ? { ...writeCtx, keptOptionValues: union } : writeCtx;
  };

  /**
   * The dry run's verdict for one coerced row — asked of the engine, never
   * derived here (#4633 ruling D). `null` means this protocol offers no
   * validate-only operation, so no engine verdict exists to report; the caller
   * falls back to the coercion + resolution verdict it already has rather than
   * inventing one.
   *
   * Runs on EVERY dry run, whatever `runAutomations` says. The write's
   * `beforeInsert` hooks fire before validation and could in principle derive
   * a field this reports on — a boundary commit 18189983d documents and deliberately does
   * not close, because firing user-authored hooks (mail, outbound calls,
   * writes to other objects) inside a preview is the retired `validateOnly`
   * defect in a new spelling. Gating on `!runAutomations` instead would leave
   * the DEFAULT dry run (`runAutomations` has defaulted to true since #2922)
   * with no validation at all, which is the false all-clear this card exists
   * to close.
   *
   * [#44465] What the engine does with that boundary: where a hook the app
   * declares would run for the write, a BLANK it finds is one of the row's
   * `warnings` ("the app may fill it"), not a refusal, and the row is reported
   * `ok` with it (`reportPreview`).
   */
  const previewVerdicts = async (
    data: Record<string, any> | Array<Record<string, any>>,
    mode: 'insert' | 'update',
    rowCtx: typeof writeCtx,
  ): Promise<NonNullable<ValidateDataResponse['results']> | null> => {
    if (typeof p.validateData !== 'function') return null;
    const res = await p.validateData({
      object: objectName, data, mode,
      // The SAME context the write would carry, so a historical import's
      // `skipStateMachine`, the caller's locale and the row's kept option
      // values (#22183) reach validation here exactly as they reach it on the
      // write path.
      context: rowCtx,
      ...(environmentId ? { environmentId } : {}),
    });
    return res?.results ?? [];
  };
  const previewVerdict = async (
    data: Record<string, any>,
    mode: 'insert' | 'update',
    rowCtx: typeof writeCtx,
  ): Promise<PreviewVerdict | null> => {
    const verdicts = await previewVerdicts(data, mode, rowCtx);
    return verdicts === null ? null : (verdicts[0] ?? null);
  };

  /**
   * [#26684] The dry run's verdicts for a run of CREATE rows, asked of the
   * engine as ONE multi-row insert preview, in file order — the batch the
   * commit's flush hands `insertManyData`. The engine's multi-row `validate()`
   * judges each row with the earlier rows of the same call that its rules
   * admitted (#25579: a child rule reading a parent roll-up counts them), so
   * the dry run refuses the rows the commit refuses. ⛔ Nothing here re-reads
   * or re-judges a rule: the accumulation is the engine's, as on the write.
   *
   * One context for the run, the union of its rows' kept option values, as
   * the commit's batch call carries (`ctxForRows`).
   *
   * A call that throws, or answers a verdict count other than one per row, is
   * degraded as the commit's flush degrades a failed batch: each row is asked
   * alone, so a row the engine refuses outright (an undeclared field) carries
   * its own refusal, as `insertManyData` culls it per row; the rows that
   * survive alone are then asked again together, so they still see each
   * other.
   */
  type PreviewVerdict = NonNullable<ValidateDataResponse['results']>[number];
  type PreviewOutcome = { verdict: PreviewVerdict | null } | { thrown: unknown };
  const previewCreateRun = async (run: ReadonlyArray<PendingCreate>): Promise<PreviewOutcome[]> => {
    const ask = async (part: ReadonlyArray<PendingCreate>): Promise<PreviewOutcome[]> => {
      const verdicts = await previewVerdicts(part.map((b) => b.data), 'insert', writeCtxFor(part.map((b) => b.kept)));
      if (verdicts === null) return part.map(() => ({ verdict: null }));
      if (verdicts.length !== part.length) {
        throw Object.assign(
          new Error(`validateData returned ${verdicts.length} verdict(s) for ${part.length} row(s)`),
          { code: 'ERR_BULK_RESULT_MISMATCH' },
        );
      }
      return verdicts.map((verdict) => ({ verdict }));
    };
    try {
      return await ask(run);
    } catch (batchError) {
      if (run.length === 1) return [{ thrown: batchError }];
      const alone: PreviewOutcome[] = [];
      for (const b of run) {
        try { alone.push((await ask([b]))[0]!); } catch (e) { alone.push({ thrown: e }); }
      }
      const survivors = run.filter((_, k) => !('thrown' in alone[k]!));
      if (survivors.length < 2 || survivors.length === run.length) return alone;
      const together = await ask(survivors).catch(() => null);
      if (!together) return alone;
      let s = 0;
      return alone.map((o) => ('thrown' in o ? o : together[s++]!));
    }
  };

  /**
   * One dry-run row's report from its engine verdict (#4633). `existing` is
   * the matched record of an update-resolved row; a create-resolved row has
   * none. `null` (no validate-only operation) reports the row on the coercion
   * + resolution verdict the caller already has.
   */
  const reportPreview = (
    i: number, rowNo: number, verdict: PreviewVerdict | null, existing?: Record<string, any>,
  ): void => {
    if (verdict && !verdict.valid) {
      errCount++;
      const first = verdict.errors[0];
      results[i] = {
        row: rowNo, ok: false, action: 'failed',
        ...(first?.field ? { field: first.field } : {}),
        code: first?.code ?? 'VALIDATION_FAILED',
        error: composeValidationMessage(verdict.errors),
      };
      return;
    }
    okCount++;
    // A warn-first deployment ADMITS some findings; the row is ok
    // because the write would store it, and the complaint rides
    // along so "accepted for now" is visible rather than silent. [#44465] So
    // does a blank a hook of the app may still fill; that row is stored only
    // if the hook fills it.
    const admitted = verdict?.warnings?.length ? { warnings: verdict.warnings } : {};
    // [#20701] What the write would strip from this row, from the same verdict.
    const drops = rowDrops(verdict?.droppedFields);
    if (existing) { updated++; results[i] = { row: rowNo, ok: true, action: 'updated', id: String(existing.id ?? '') || undefined, ...admitted, ...drops }; }
    else { created++; results[i] = { row: rowNo, ok: true, action: 'created', ...admitted, ...drops }; }
  };

  /**
   * [#47113] The dry run's look for taken unique keys; `undefined` where there
   * is nothing to look for. A protocol with no validate-only operation gets
   * none, for the reason {@link ImportProtocolLike.validateData} gives: its
   * write is not the engine's.
   */
  let duplicates: Promise<ImportDuplicates | undefined> | undefined;
  const loadDuplicates = async (): Promise<ImportDuplicates | undefined> => {
    if (typeof p.validateData !== 'function' || typeof p.getMetaItem !== 'function') return undefined;
    let item: unknown;
    try {
      item = ((await p.getMetaItem({ type: 'object', name: objectName })) as { item?: unknown } | undefined)?.item;
    } catch { /* the declaration the caller has read, if any, says it */ }
    const tenantId: unknown = context?.tenantId;
    return ImportDuplicates.of(item ?? opts.declaration, typeof tenantId === 'string' && tenantId !== '' ? tenantId : undefined, {
      idsOf: async (where) => findRows(await p.findData(findArgsBase({
        object: objectName, query: { object: objectName, where, fields: ['id'], limit: 2 },
      }))).map((record) => String(record?.id)),
      companiesOf: (of) => companiesOfRows(opts, of, writeCtx),
      changes: (field, stored, sent) => !holdsKeyValue(stored, sent, metaMap.get(field)?.type),
    });
  };
  const keyLabel = (key: ImportUniqueKey): string => key.authored.map(fieldLabel).join(' + ');
  /** The row a taken key refuses: the code the write answers, and for a stored record its sentence too. */
  const duplicateRow = (rowNo: number, { key, heldBy }: DuplicateFinding): ImportRowResult => {
    const say = { locale: coerceCtx.locale, translate: coerceCtx.translate };
    const labels = key.authored.map((f) => metaMap.get(f)?.label?.trim());
    // As the write's own sentence: a field with no label is not named.
    const sentence = (): string => {
      if (!labels.every((l): l is string => !!l)) return renderOperationMessage({ messageKey: 'duplicate_record' }, say);
      if (labels.length === 1) return renderOperationMessage({ messageKey: 'duplicate_record_field', params: { field: labels[0]! } }, say);
      const quoted = labels.map((label) => renderOperationMessage({ messageKey: 'field_label_quoted', params: { label } }, say));
      const fields = quoted.join(renderOperationMessage({ messageKey: 'field_label_list_separator' }, say));
      return renderOperationMessage({ messageKey: 'duplicate_record_fields', params: { fields } }, say);
    };
    return {
      row: rowNo, ok: false, action: 'failed', code: 'UNIQUE_VIOLATION',
      ...(key.authored.length === 1 ? { field: key.authored[0] } : {}),
      error: heldBy === 'record' ? sentence()
        : renderValidationMessage({ messageKey: 'import_duplicate_in_file', label: keyLabel(key), field: key.authored.join(' + ') }, say),
    };
  };
  /** What the dry run has said about how far it looked: each key once, on the first row it is true of. */
  const notedKeys = { checked: new Set<ImportUniqueKey>(), unchecked: new Set<ImportUniqueKey>() };
  const duplicateWarnings = (note: DuplicateNote): ValidateDataIssue[] => (['checked', 'unchecked'] as const).flatMap((kind) => {
    const keys = note[kind].filter((key) => !notedKeys[kind].has(key));
    if (keys.length === 0) return [];
    for (const key of keys) notedKeys[kind].add(key);
    const field = keys[0]!.authored[0]!;
    const message = renderValidationMessage(
      { messageKey: kind === 'checked' ? 'import_duplicates_among_visible' : 'import_duplicates_not_checked', label: keys.map(keyLabel).join('; '), field },
      { locale: coerceCtx.locale, translate: coerceCtx.translate },
    );
    return [{ field, code: 'judged_on_import', message }];
  });
  type PreviewedRow = { index: number; rowNo: number; verdict: PreviewVerdict | null; data: Record<string, any>; existing?: Record<string, any> };
  /** Report rows the engine has judged, after the look for taken keys among those it accepts. */
  const reportPreviews = async (previewed: readonly PreviewedRow[]): Promise<void> => {
    const accepted = previewed.filter(({ verdict }) => verdict?.valid === true);
    const looked = accepted.length > 0 ? await (duplicates ??= loadDuplicates()) : undefined;
    const answers = looked ? await looked.judge(accepted.map(({ verdict, data, existing }): DuplicateCandidate => {
      const written = { ...data };
      for (const { fields } of verdict?.droppedFields ?? []) for (const f of fields) delete written[f];
      return { data: written, ...(existing ? { target: existing } : {}) };
    })) : [];
    for (const { index, rowNo, verdict, existing } of previewed) {
      const answer = answers[accepted.findIndex((row) => row.index === index)];
      if (answer && 'heldBy' in answer) {
        errCount++;
        results[index] = duplicateRow(rowNo, answer);
        continue;
      }
      const notes = answer ? duplicateWarnings(answer) : [];
      reportPreview(index, rowNo, verdict && notes.length > 0 ? { ...verdict, warnings: [...(verdict.warnings ?? []), ...notes] } : verdict, existing);
    }
  };

  /**
   * Compose a row's `error` from the engine's findings the way
   * `ValidationError` composes its own message — author-written rule text when
   * there is one, `field (code)` otherwise, joined by `; `. Presentation only:
   * the verdict and every sentence in it come from the engine. It is spelled
   * out here because `validateData` returns structured findings rather than a
   * rendered message, and the two halves must read identically.
   */
  const composeValidationMessage = (issues: ValidateDataIssue[]): string =>
    issues.map((f) => (f.message?.trim() ? f.message : `${f.field} (${f.code})`)).join('; ') || 'Validation failed';

  // Sparse-indexed by row position `i` (not push-only): CREATE rows are
  // resolved immediately but their write is deferred to a later batch flush,
  // so their result would otherwise land out of order relative to
  // immediately-written update/skip rows interleaved between them.
  const results: ImportRowResult[] = new Array(rows.length);
  let okCount = 0, errCount = 0, created = 0, updated = 0, skipped = 0;
  let cancelled = false;

  const snapshot = (processed: number): ImportProgress => ({
    processed, total: rows.length, created, updated, skipped, errors: errCount,
  });

  // CREATE rows are buffered here and flushed through `p.createManyData`
  // (one round-trip per batch) when the protocol supports it. A protocol
  // without `createManyData` never buffers — `canBulkCreate` is false and
  // creates fall back to the original inline per-row `createData` call.
  const canBulkCreate = typeof p.createManyData === 'function';
  // Partial-success flush (framework#3172): preferred when the protocol
  // offers it — a row that fails validation is a per-row verdict from one
  // batch call, so a bad row never forces the whole-batch degradation that
  // re-runs beforeInsert hooks on its siblings.
  const canPartialCreate = typeof p.insertManyData === 'function';
  type PendingCreate = { index: number; rowNo: number; data: Record<string, any>; kept: Record<string, string[]> };
  const pendingCreates: PendingCreate[] = [];
  // [#26684] A dry run's CREATE rows, buffered as the commit buffers them and
  // previewed at the same checkpoints in the same runs (`flushPendingPreviews`).
  const pendingPreviews: PendingCreate[] = [];
  // bulkWrite is at-least-once: a retry (or a mismatch-driven degradation) may
  // re-run a create whose prior attempt already committed. Every buffered
  // CREATE row is therefore pre-assigned a client-generated id at flush time
  // (framework#3173) — stable across attempts — so a retry can recheck by id
  // ($in) and re-insert only the rows that truly did not land. This is exact
  // for EVERY write mode (including pure insert with legitimate duplicate
  // rows, where a natural-key recheck could not distinguish copies).
  let lastBatchUncertain = false;
  // Set when a flush's write succeeded but its post-write roll-up summary
  // recompute exhausted retries (framework#3147). The rows ARE written; we mark
  // them created-with-a-warning code rather than failing (or re-writing) them.
  let flushSummaryStale = false;
  // A refusal of a stored write is no blip, whatever words are in it (an object
  // named `network_link`): sent again, the row would be stored twice.
  const isTransientError = (e: unknown) => storedNote(e, objectName) === undefined && defaultIsTransientError(e);
  const isUncertainOutcome = (e: unknown) =>
    defaultIsTransientError(e) || (e as { code?: unknown } | null)?.code === 'ERR_BULK_RESULT_MISMATCH';
  // A post-write summary recompute failure (ERR_SUMMARY_RECOMPUTE) means the
  // records were written; recover the written records from the error rather
  // than letting the write look failed (which would re-create → duplicate).
  const recoverSummaryStale = (e: unknown): unknown[] | null => {
    const err = e as { code?: unknown; written?: unknown } | null;
    if (err?.code === 'ERR_SUMMARY_RECOMPUTE') {
      flushSummaryStale = true;
      return Array.isArray(err.written) ? err.written : (err.written != null ? [err.written] : []);
    }
    return null;
  };
  // Exact idempotency recheck (framework#3173): buffered CREATE rows carry a
  // pre-assigned id, so "did the lost-response attempt actually commit?" is
  // answered precisely by an id $in query — no natural key, no clocks, and
  // legitimate duplicate rows (pure insert mode) resolve correctly because
  // each copy has its own id.
  const recheckByIds = async (chunk: Array<Record<string, any>>): Promise<Map<string, any>> => {
    const ids = chunk.map((r) => r.id).filter((v) => v != null && v !== '');
    if (ids.length === 0) return new Map();
    const r = await p.findData(findArgsBase({
      object: objectName,
      query: { object: objectName, where: { id: { $in: ids } }, limit: ids.length },
    }));
    // [#47314] A `char(n)` key reads filled up with blanks (PostgreSQL), and the database compares it without them.
    const sent = new Set(ids.map(String));
    const sentForm = (id: string) => (sent.has(id) ? id : id.trimEnd());
    return new Map(findRows(r).map((rec: any) => [sentForm(String(rec.id)), rec]));
  };
  // [#44981] Asked at each flush that holds a row without an id: the driver
  // keeps its reading. A question that fails is a "no", the safe one: the id
  // made here is then refused by the database, and nothing is stored twice.
  // A row that owes its id is written the same way: no id is made for it.
  let owesId: Promise<boolean> | undefined;
  const databaseMakesKey = async (): Promise<boolean> => {
    if (await (owesId ??= importRowOwesId(p, objectName))) return true;
    try {
      return await p.databaseMakesKey?.({ object: objectName, ...(context ? { context } : {}), ...(environmentId ? { environmentId } : {}) }) === true;
    } catch {
      return false;
    }
  };
  const reportCreated = (
    { index, rowNo }: Pick<PendingCreate, 'index' | 'rowNo'>, record: unknown, drops: readonly DroppedFieldsEvent[] | undefined,
    note?: Pick<ImportRowResult, 'code' | 'error'>,
  ): void => {
    const id = extractRecordId(record);
    okCount++; created++;
    if (id != null) writtenBy?.set(id, index);
    if (collectUndo && id != null) undoLog.created.push(id);
    results[index] = { row: rowNo, ok: true, action: 'created', id,
      ...(note ?? (flushSummaryStale ? { code: 'SUMMARY_RECOMPUTE_FAILED' } : {})),
      ...rowDrops(drops) };
  };
  /** [#44981] Write one row whose key the database makes: one attempt, whatever it answers (module docblock). */
  const createOnce = async (row: PendingCreate): Promise<void> => {
    flushSummaryStale = false;
    try {
      const res = await p.createData({
        object: objectName, data: row.data, context: writeCtxFor([row.kept]),
        ...(environmentId ? { environmentId } : {}),
      });
      reportCreated(row, res, responseDrops(res));
    } catch (e) {
      const recovered = recoverSummaryStale(e);
      if (recovered) return reportCreated(row, recovered[0], undefined); // record written; summary stale
      const note = storedNote(e, objectName);
      if (note) return reportCreated(row, storedRecordOf(e), undefined, note); // record written; its answer refused
      errCount++;
      results[row.index] = isAnswerMissing(e, objectName)
        ? { row: row.rowNo, ok: false, action: 'failed', code: 'IMPORT_ROW_OUTCOME_UNKNOWN', error: outcomeUnknownMessage() }
        : toFailedResult(row.rowNo, e, objectName);
    }
  };
  const flushPendingCreates = async (): Promise<void> => {
    if (pendingCreates.length === 0) return;
    flushSummaryStale = false;
    const flushed = pendingCreates.splice(0, pendingCreates.length);
    coerceCtx.numbers.noteWrite(objectName, flushed.map(({ data }) => data));
    const isKeyless = ({ data }: PendingCreate) => data.id == null || data.id === '';
    const databaseKeyed = flushed.some(isKeyless) && await databaseMakesKey() ? flushed.filter(isKeyless) : [];
    for (const { data } of databaseKeyed) delete data.id;
    const batch = databaseKeyed.length > 0 ? flushed.filter((b) => !databaseKeyed.includes(b)) : flushed;
    // Pre-assign ids once per row (framework#3173) — the closures below see
    // the same row objects on every retry attempt, so the ids are stable. An
    // id the user supplied explicitly is respected.
    const unnamed = batch.filter(isKeyless);
    const minted = await newRowIds(p, { object: objectName, count: unnamed.length, ...(context ? { context } : {}), ...(environmentId ? { environmentId } : {}) });
    unnamed.forEach(({ data }, i) => { data.id = minted[i]!; });
    if (collectUndo && onBeforeCreate) await onBeforeCreate(minted, minted.length < flushed.length);
    if (shouldStop?.()) { cancelled = true; return; }
    // [#22183] Each row's kept option values, keyed by the row object itself
    // (the same objects `bulkWrite` hands the closures), so every write call
    // below carries the values of exactly the rows it writes.
    const keptByRow = new Map<Record<string, any>, Record<string, string[]>>(batch.map((b) => [b.data, b.kept]));
    const ctxForRows = (chunkRows: ReadonlyArray<Record<string, any>>) => writeCtxFor(chunkRows.map((r) => keptByRow.get(r)));
    // [#20701] Each row's drop report, recorded by the write call that wrote
    // it and keyed by the row object itself (`bulkWrite` hands the closures
    // the same objects it was given), because `bulkWrite`'s per-row result
    // carries only the record. A row a retry found already committed has no
    // entry: the response that would have carried its report was lost.
    const dropsByRow = new Map<Record<string, any>, readonly DroppedFieldsEvent[] | undefined>();
    // The note of each row a refused batch stored, keyed the same way.
    const notesByRow = new Map<Record<string, any>, ReturnType<typeof storedNote>>();
    // Recheck helper shared by both write paths: on attempt > 1 split the
    // chunk into rows that already landed (by id) and rows still to create.
    const splitByExisting = async (chunk: Array<Record<string, any>>) => {
      const existingByIdx = new Map<number, Record<string, any>>();
      const toCreate: Array<Record<string, any>> = [];
      const found = await recheckByIds(chunk);
      chunk.forEach((row, i) => {
        const hit = row.id != null ? found.get(String(row.id)) : undefined;
        if (hit) existingByIdx.set(i, hit); else toCreate.push(row);
      });
      return { existingByIdx, toCreate };
    };
    const writeResults: BulkWriteRowResult[] = await bulkWrite(
      batch.map(b => b.data),
      {
        // Flush cadence follows progressEvery, but the write batch itself is
        // capped independently — a caller-supplied progressEvery far above
        // the issue's suggested 100-500 rows/batch must not translate into
        // one oversized multi-row INSERT statement.
        batchSize: Math.min(progressEvery, MAX_CREATE_BATCH_SIZE),
        isTransientError,
        // Partial-success path (framework#3172): per-row verdicts from one
        // call; a bad row never degrades the batch.
        ...(canPartialCreate ? {
          writeBatchPartial: async (chunk: Array<Record<string, any>>, { attempt }: { attempt: number }) => {
            let toCreate = chunk;
            let existingByIdx = new Map<number, Record<string, any>>();
            if (attempt > 1) {
              ({ existingByIdx, toCreate } = await splitByExisting(chunk));
            }
            try {
              let freshOutcomes: Array<{ ok: boolean; record?: any; error?: unknown; droppedFields?: DroppedFieldsEvent[] }>;
              if (toCreate.length === 0) {
                freshOutcomes = [];
              } else {
                try {
                  freshOutcomes = (await p.insertManyData!({
                    object: objectName, records: toCreate, context: ctxForRows(toCreate),
                    ...(environmentId ? { environmentId } : {}),
                  })).outcomes;
                } catch (e) {
                  // Rows written but summary recompute failed: recover the
                  // outcome array carried on the error (framework#3147).
                  const recovered = recoverSummaryStale(e);
                  if (!recovered) throw e;
                  freshOutcomes = recovered as Array<{ ok: boolean; record?: any; error?: unknown; droppedFields?: DroppedFieldsEvent[] }>;
                }
              }
              if (!Array.isArray(freshOutcomes) || freshOutcomes.length !== toCreate.length) {
                throw Object.assign(
                  new Error(`insertManyData returned ${Array.isArray(freshOutcomes) ? `${freshOutcomes.length} outcome(s)` : String(typeof freshOutcomes)} for ${toCreate.length} row(s)`),
                  { code: 'ERR_BULK_RESULT_MISMATCH' },
                );
              }
              // [#20701] Outcome `k` is `toCreate[k]`'s, so its report is that row's.
              toCreate.forEach((row, k) => { dropsByRow.set(row, freshOutcomes[k].ok ? freshOutcomes[k].droppedFields : undefined); });
              lastBatchUncertain = false;
              let k = 0;
              return chunk.map((_row, i) => existingByIdx.has(i)
                ? { ok: true, record: existingByIdx.get(i)! }
                : freshOutcomes[k++]);
            } catch (e) {
              lastBatchUncertain = isUncertainOutcome(e);
              throw e;
            }
          },
        } : {}),
        writeBatch: async (chunk, { attempt }) => {
          let toCreate = chunk;
          let existingByIdx = new Map<number, Record<string, any>>();
          if (attempt > 1) {
            // A prior attempt may have committed before its response was lost:
            // recheck by pre-assigned id and only create the missing rows.
            ({ existingByIdx, toCreate } = await splitByExisting(chunk));
          }
          try {
            let createdRecords: any[];
            if (toCreate.length === 0) {
              createdRecords = [];
            } else {
              try {
                createdRecords = (await p.createManyData!({
                  object: objectName, records: toCreate, context: ctxForRows(toCreate),
                  ...(environmentId ? { environmentId } : {}),
                })).records;
              } catch (e) {
                // Records written but summary recompute failed: recover them.
                const recovered = recoverSummaryStale(e);
                // Records written but their answer refused: every one is stored
                // under the id it was sent with, so none goes on to `writeOne`.
                const note = recovered ? undefined : storedNote(e, objectName);
                if (!recovered && !note) throw e;
                if (note) for (const row of toCreate) notesByRow.set(row, note);
                createdRecords = recovered ?? toCreate;
              }
            }
            // Surface a short/non-array createManyData return as a failed batch
            // (framework#3151) rather than padding the reassembly with undefined
            // — this drops into per-row degradation, which rechecks first.
            if (!Array.isArray(createdRecords) || createdRecords.length !== toCreate.length) {
              throw Object.assign(
                new Error(`createManyData returned ${Array.isArray(createdRecords) ? `${createdRecords.length} record(s)` : String(typeof createdRecords)} for ${toCreate.length} row(s)`),
                { code: 'ERR_BULK_RESULT_MISMATCH' },
              );
            }
            lastBatchUncertain = false;
            // Reassemble one record per input row: rechecked-existing rows use
            // the found record, the rest are consumed in order from created.
            let k = 0;
            return chunk.map((_row, i) => existingByIdx.has(i) ? existingByIdx.get(i)! : createdRecords[k++]);
          } catch (e) {
            lastBatchUncertain = isUncertainOutcome(e);
            throw e;
          }
        },
        writeOne: async (row, { attempt }) => {
          if (attempt > 1 || lastBatchUncertain) {
            const found = await recheckByIds([row]);
            const hit = row.id != null ? found.get(String(row.id)) : undefined;
            if (hit) return hit; // already committed by a prior attempt
          }
          try {
            const res = await p.createData({
              object: objectName, data: row, context: ctxForRows([row]),
              ...(environmentId ? { environmentId } : {}),
            });
            dropsByRow.set(row, responseDrops(res)); // [#20701] one row's response, so the row's report
            return res;
          } catch (e) {
            const recovered = recoverSummaryStale(e);
            if (recovered) return recovered[0]; // record written; summary stale
            throw e;
          }
        },
      },
    );
    for (const res of writeResults) {
      const row = batch[res.index];
      const note = res.ok ? notesByRow.get(row.data) : storedNote(res.error, objectName);
      if (res.ok) {
        reportCreated(row, res.record, dropsByRow.get(row.data), note);
      } else if (note) {
        reportCreated(row, row.data, undefined, note); // stored under the id it was sent with
      } else {
        errCount++;
        results[row.index] = toFailedResult(row.rowNo, res.error, objectName);
      }
    }
    for (const row of databaseKeyed) {
      // Asked before each: sent singly, a flush can take longer than one batch.
      if (shouldStop?.()) { cancelled = true; return; }
      await createOnce(row);
    }
  };

  /**
   * [#26684] The dry run's counterpart of {@link flushPendingCreates}: the
   * buffered CREATE rows previewed in the commit's runs — the same checkpoints
   * (every `progressEvery` rows, and the end) and the same run length
   * (`Math.min(progressEvery, MAX_CREATE_BATCH_SIZE)`, the commit's
   * `bulkWrite` batch size) — so each run is the batch the commit writes.
   * Each row still gets its own verdict, reported as before.
   */
  const flushPendingPreviews = async (): Promise<void> => {
    if (pendingPreviews.length === 0) return;
    const batch = pendingPreviews.splice(0, pendingPreviews.length);
    const runLength = Math.min(progressEvery, MAX_CREATE_BATCH_SIZE);
    for (let start = 0; start < batch.length; start += runLength) {
      const run = batch.slice(start, start + runLength);
      const outcomes = await previewCreateRun(run);
      const judged: PreviewedRow[] = [];
      run.forEach((b, k) => {
        const outcome = outcomes[k]!;
        if ('thrown' in outcome) {
          errCount++;
          results[b.index] = toFailedResult(b.rowNo, outcome.thrown, objectName);
        } else {
          judged.push({ index: b.index, rowNo: b.rowNo, verdict: outcome.verdict, data: b.data });
        }
      });
      await reportPreviews(judged);
    }
  };

  return (async () => {
    // [#27465] A key naming a multi-value or structured field can match no
    // row, so every row fails with the refusal, before any row is coerced,
    // read or written. The import door refuses such a request before it gets
    // here; this answers the callers that reach the runner without it.
    const refusedKey = writeMode === 'insert' ? undefined : multiValueMatchKeyRefusal(matchFields, metaMap);
    if (refusedKey) {
      const error = multiValueMatchKeyMessage(refusedKey.fields);
      for (let i = 0; i < rows.length; i++) {
        results[i] = {
          row: i + 1, ok: false, action: 'failed', field: refusedKey.fields[0], code: 'VALIDATION_ERROR', error,
        };
      }
      errCount = rows.length;
      if (onProgress) await onProgress(snapshot(rows.length));
      return { ...snapshot(rows.length), ok: okCount, results, cancelled, ...(collectUndo ? { undoLog } : {}) };
    }
    readsNumbers = await references.isAskedBy(rows);
    sharingKey = await rowsSharingKey();
    for (let i = 0; i < rows.length; i++) {
      if (shouldStop?.()) { cancelled = true; break; }
      const rowNo = i + 1;
      try {
        // 1. Coerce every cell to its storage value (+ resolve lookups).
        const { data, errors, keptOptionValues, inexactNumbers, found } = await readRow(i);
        const shared = sharingKey.get(i);
        if (errors.length > 0) {
          const first = errors[0];
          errCount++;
          results[i] = {
            row: rowNo, ok: false, action: 'failed', field: first.field, code: first.code, error: first.message,
            errors: errors.map(reportedCellError),
          };
        } else if (shared && shared.rowNos.length > 1) {
          // [#26133] Another row of this import carries the same key.
          errCount++;
          results[i] = {
            row: rowNo, ok: false, action: 'failed', code: 'DUPLICATE_MATCH_KEY',
            error: duplicateMatchKeyMessage(shared.rowNos, shared.keySet),
          };
        } else {
          // [#22183] This row's write context: the kept option values ride along.
          const rowCtx = writeCtxFor([keptOptionValues]);
          // 2. Decide create vs update vs skip.
          let existing: MatchVerdict = 'none';
          let matchedKeySet: string[] = [];
          let nonScalarFields: string[] | undefined;
          let inexactFields: string[] | undefined;
          let handled = false;
          let names: string[] = [];
          if (writeMode !== 'insert') {
            ({ match: existing, keySet: matchedKeySet, nonScalarFields, inexactFields, names } = found ?? await findExisting(i, data, inexactNumbers));
            if (await isWritten(names)) {
              errCount++;
              results[i] = { row: rowNo, ok: false, action: 'failed', code: 'DUPLICATE_MATCH_KEY', error: alreadyWrittenMessage(matchedKeySet) };
              handled = true;
            } else if (existing === 'non_scalar' || existing === 'inexact') {
              // [#39764 R-c] A key value that is an object or an array: never
              // matched (it would read as a filter) and never created.
              // [#42994] Nor is one whose digits a number lost: it would match
              // the record keyed by the rounded number.
              const inexact = inexactKeyRefusal(inexactFields ?? [], (f) => metaMap.get(f)?.type);
              const fields = nonScalarFields ?? inexact.fields;
              errCount++;
              results[i] = {
                row: rowNo, ok: false, action: 'failed',
                code: existing === 'inexact' ? 'INEXACT_MATCH_KEY' : 'NON_SCALAR_MATCH_KEY',
                ...(fields[0] !== undefined ? { field: fields[0] } : {}),
                error: existing === 'inexact' ? inexactMatchKeyMessage(inexact) : nonScalarMatchKeyMessage(fields),
              };
              handled = true;
            } else if (existing === 'ambiguous') {
              errCount++;
              results[i] = { row: rowNo, ok: false, action: 'failed', code: 'AMBIGUOUS_MATCH', error: ambiguousMatchMessage(matchedKeySet) };
              handled = true;
            } else if (existing === 'blank' && blankKeyIsRowError) {
              // Ordered key sets: a row no set can identify is an error, never
              // a silent create or skip.
              errCount++;
              results[i] = {
                row: rowNo, ok: false, action: 'failed', code: 'BLANK_MATCH_KEY',
                error: blankMatchKeyMessage(keySets),
              };
              handled = true;
            } else if (existing === 'blank' && (skipBlankMatchKey || writeMode === 'update')) {
              // Blank match key: skip when asked, else fall through to create.
              skipped++;
              results[i] = { row: rowNo, ok: true, action: 'skipped', code: 'BLANK_MATCH_KEY' };
              handled = true;
            }
          }

          if (!handled) {
            const willUpdate = existing && typeof existing === 'object';
            const willCreate = !willUpdate && (writeMode === 'insert' || writeMode === 'upsert');
            if (willUpdate || willCreate) for (const name of names) writtenBy?.set(name, i);

            if (!willUpdate && !willCreate) {
              // update mode, no match → skip.
              skipped++;
              results[i] = { row: rowNo, ok: true, action: 'skipped', code: 'NO_MATCH' };
            } else if (dryRun) {
              // Ask the engine for the verdict this row would get (#4633).
              // The write path needs no counterpart: `validateRecord` runs
              // there for real, after the hooks, and the row report is built
              // from the very same findings by `toFailedResult`.
              //
              // [#22445] An update is asked about the row it would write: the
              // matched record's id rides in the payload exactly as the
              // write's `updateData` folds it (`{ ...data, id }`), and an
              // `update`-mode preview reads the row that id names, under this
              // row's context, and judges the stored row merged with the
              // patch, as the by-id update does. Nothing new crosses the
              // protocol: the id is the address every update door already
              // carries in the payload.
              //
              // [#26684] A create is not asked alone: it is buffered like the
              // commit's create and previewed with the rows of its batch
              // (`flushPendingPreviews`), so a rule that counts the earlier
              // rows of the batch judges it as the commit's write does. An
              // update is asked alone, as it is written alone.
              if (willUpdate) {
                const target = existing as Record<string, any>;
                const patch = updatePatch(data, matchedKeySet, target);
                const verdict = await previewVerdict({ ...patch, id: target.id }, 'update', rowCtx);
                await reportPreviews([{ index: i, rowNo, verdict, data: patch, existing: target }]);
              } else {
                pendingPreviews.push({ index: i, rowNo, data, kept: keptOptionValues });
              }
            } else if (willUpdate) {
              const target = existing as Record<string, any>;
              const patch = updatePatch(data, matchedKeySet, target);
              coerceCtx.numbers.noteWrite(objectName, [patch]);
              let res2: unknown;
              let updateSummaryStale = false;
              let note: ReturnType<typeof storedNote>;
              let updateDrops: readonly DroppedFieldsEvent[] | undefined;
              try {
                res2 = await withTransientRetry(() => p.updateData({ object: objectName, id: target.id, data: patch, context: rowCtx, ...(environmentId ? { environmentId } : {}) }), { isTransientError });
                updateDrops = responseDrops(res2); // [#20701] read off the response, never off a recovered record
              } catch (e) {
                // Record updated but summary recompute failed (framework#3147):
                // the update landed, so recover rather than fail the row.
                const recovered = recoverSummaryStale(e);
                // Record updated but its answer refused: it landed as well.
                note = recovered ? undefined : storedNote(e, objectName);
                if (!recovered && !note) throw e;
                res2 = recovered?.[0]; updateSummaryStale = recovered !== null;
              }
              const id = extractRecordId(res2) ?? String(target.id);
              okCount++; updated++;
              if (collectUndo && target.id != null) {
                undoLog.updated.push({ id: String(target.id), before: captureBefore(target, patch) });
              }
              results[i] = { row: rowNo, ok: true, action: 'updated', id,
                ...(note ?? (updateSummaryStale ? { code: 'SUMMARY_RECOMPUTE_FAILED' } : {})),
                ...rowDrops(updateDrops) };
            } else if (canBulkCreate) {
              // Buffer — the actual write happens in a batched flush below.
              pendingCreates.push({ index: i, rowNo, data, kept: keptOptionValues });
            } else {
              // No bulk-create primitive on this protocol: original inline path.
              // Wrap in transient retry to match the update path above (L352)
              // and the batched create path (bulkWrite's internal retry) — a
              // single `fetch failed` blip must not silently drop the row
              // (framework#3150).
              let res2: unknown;
              let note: ReturnType<typeof storedNote>;
              coerceCtx.numbers.noteWrite(objectName, [data]);
              try {
                res2 = await withTransientRetry(() => p.createData({ object: objectName, data, context: rowCtx, ...(environmentId ? { environmentId } : {}) }), { isTransientError });
              } catch (e) {
                note = storedNote(e, objectName);
                if (!note) throw e;
                res2 = storedRecordOf(e) ?? data;
              }
              reportCreated({ index: i, rowNo }, res2, note ? undefined : responseDrops(res2), note);
            }
          }
        }
      } catch (err: any) {
        errCount++;
        results[i] = toFailedResult(rowNo, err, objectName);
      }

      const processed = i + 1;
      if (processed % progressEvery === 0 || processed === rows.length) {
        // Flush before reporting/cancelling so counts and `processed` reflect
        // every row up to this checkpoint, not just decided-but-unwritten ones.
        await flushPendingPreviews();
        await flushPendingCreates();
        if (onProgress) await onProgress(snapshot(processed));
      }
      if (processed < rows.length && processed % progressEvery === 0) {
        // Yield BEFORE polling the flag: a cancel request can only set it
        // once its HTTP handler gets event-loop time (framework#2824).
        await yieldToEventLoop();
        if (shouldCancel && (await shouldCancel())) { cancelled = true; break; }
      }
    }

    await flushPendingPreviews();
    await flushPendingCreates();
    const compacted = results.filter((r): r is ImportRowResult => r !== undefined);

    return {
      ...snapshot(compacted.length), ok: okCount, results: compacted, cancelled,
      ...(collectUndo ? { undoLog } : {}),
    };
  })();
}
