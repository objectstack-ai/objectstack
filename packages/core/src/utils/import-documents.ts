// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] Import documents together with their lines: a mapping with `children`.
 *
 * A row of the file is one LINE; the columns of the mapping's own `fieldMapping`
 * name the DOCUMENT it belongs to. The rows of one document are written as one
 * unit; reading a cell, finding a stored record and wording a refusal are `runImport`'s own.
 *
 * ## Which rows are one document
 *
 * Read in the order of the file, so that a document repeated on each row and one
 * written once above its lines are one rule:
 *
 *  - A row with every document cell blank goes on with the document above.
 *  - A row with document cells goes on with it when it has the same key; with no
 *    key to compare, when each cell it fills equals the document's.
 *  - Any other row with document cells starts a document, ⛔ also one that is
 *    then refused: its lines must never slide into the document above.
 *
 * Where the key is unique inside a company, the document's company is a part of
 * it (`company-match-key.ts`): one number in two companies is two documents. A
 * row that repeats the number and leaves a cell blank is read with the document's
 * own cell there, so a company written once, on the first row, holds for all.
 *
 * ## Whole or not at all
 *
 * Each document is written in one transaction ({@link ImportDocumentUnit}). The
 * row at fault keeps its own error, the other rows of its document answer
 * `DOCUMENT_REFUSED` and name it, and the import goes on with the next
 * document. Progress, cancel and stop are looked at between documents only.
 *
 * ⛔ Every cell is read BEFORE the transaction is opened. A lookup cell asks its
 * target field by field and ignores the error of one it does not have; inside a
 * transaction PostgreSQL would refuse every statement after it.
 *
 * ## A stored document
 *
 * Its lines have no key, so the lines of the file take the place of the stored
 * ones: those are deleted first, as the caller, and the object's own delete
 * rules run for each. Then the document, then the new lines. A document with no
 * line in the file keeps its lines.
 *
 * A closed document refuses its lines (ADR-0162), so the values that close it are
 * written last, on a new document too, as a person would do it.
 *
 * ## A dry run
 *
 * The document is judged as `runImport` judges a row, a line by its own fields
 * only: its document is not stored yet, or still holds the lines this import
 * would remove. A warning says so. Not the real write rolled back: a message
 * the app's hooks send is not taken back.
 */

import { FieldErrorCode, type DeleteDataRequest, type ValidateDataIssue, type ValidateDataResponse } from '@objectstack/spec/api';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
import { renderValidationMessage } from '@objectstack/spec/system';
import { defaultIsTransientError, withTransientRetry } from './bulk-write.js';
import { coerceRow, isBlank } from './import-coerce.js';
import type { ExportFieldMeta } from './import-field-meta.js';
import {
  createImportCoercion, extractRecordId, findRows, importReadRequest, importRowOwesId, importWriteContext, isAnswerMissing,
  responseDrops, rowDrops, toFailedResult, yieldToEventLoop,
  type ImportAction, type ImportProtocolLike, type ImportProtocolRequest, type ImportRowResult, type ImportRunSummary,
  type ImportUndoLog, type RunImportOptions,
} from './import-runner.js';
import { askingOwnersOnce } from '../security/owner-read-answers.js';
import { companiesAsFarAsKnown, companiesOfRows, findExistingIn, loadMatchTarget, withoutCompany, type MatchTarget } from './company-match-key.js';
import { CompanyReferences, companyOfRecord, type OpenRow, type RowCompany } from './company-reference.js';
import { inexactKeyRefusal, keySetOf, withoutHeldKey, type findExisting } from './match-key.js';
import { reportedCellError } from './reported-cell-error.js';
import { newRowIds } from './import-new-ids.js';

/**
 * The most lines one import writes for one document. One transaction holds them
 * all, and no other writer reaches the document until it ends.
 */
export const IMPORT_DOCUMENT_MAX_LINES = 1_000;

/** How many stored lines one read asks for, and how many lines a dry run asks the engine about at once. */
const LINE_PAGE = 200;

/** How many rows a refusal names before it stops. */
const NAMED_ROWS = 10;

/**
 * Write one document: open a transaction, hand its context to `write`, commit
 * what it answers, and undo everything when it throws. The caller's host has it
 * from its engine; one that cannot undo a write must not run a document import.
 */
export type ImportDocumentUnit = <T>(context: any, write: (context: any) => Promise<T>) => Promise<T>;

/** The protocol of a document import: the runner's, and the delete a replaced line needs. */
export interface ImportDocumentProtocolLike extends ImportProtocolLike {
  deleteData(args: ImportProtocolRequest<DeleteDataRequest>): Promise<unknown>;
}

/** The lines of the documents, index-aligned with {@link RunImportOptions.rows}. */
export interface ImportDocumentLines {
  objectName: string;
  /** The `master_detail` field that names a line's document; the import fills it. */
  relationshipField: string;
  metaMap: Map<string, ExportFieldMeta>;
  /** Each row's line, already mapped. */
  rows: Array<Record<string, any>>;
  /** Does the row fill a column of the line? */
  filled: boolean[];
  /** The fields every line must have: declared `required`, whatever the document is. */
  requiredFields: ReadonlySet<string>;
}

export interface RunDocumentImportOptions
  extends Omit<RunImportOptions, 'p' | 'matchFields' | 'skipBlankMatchKey' | 'createOnlyFields'> {
  p: ImportDocumentProtocolLike;
  /** The fields that name a document; none on an insert that has no key. */
  matchFields: string[];
  /** Does the row fill a column of the document? Index-aligned with `rows`. */
  filled: boolean[];
  lines: ImportDocumentLines;
  unit: ImportDocumentUnit;
  /** Delete these lines with one write, as the caller; answers how many went. Without it they are deleted one by one. */
  deleteLines?: (ids: string[], context: any) => Promise<unknown>;
  /** What a refusal calls the document, in the caller's language. */
  documentLabel: string;
  /** The `closedStates` of the document's object: the write that closes one goes last. */
  closedStates?: unknown;
}

/** What {@link runDocumentImport} adds to the row counts. */
export interface ImportDocumentSummary extends ImportRunSummary {
  documents: { total: number; created: number; updated: number; skipped: number; failed: number };
  lines: { created: number; deleted: number };
}

/** The rows of one document, by position in the file. */
interface ImportedDocument {
  rows: number[];
  lines: number[];
  /** Rows after the first that fill a document column, checked against it. */
  repeats: number[];
  /** What the file has wrong with it: the row reports of the rows at fault. */
  faults: ImportRowResult[];
  /** The id a new document gets; absent where the database makes it. */
  newId?: string;
  /** The company it is matched in, where its key is unique inside one and could be read; `null` for none. */
  company?: string | null;
  /** What its cells were read as for that company, before its turn (#47053). */
  before?: OpenRow;
  /** What the record it goes on to write is remembered by, where its key is unique inside a company. */
  names?: string[];
  /** The company its cells were read in, where one names a record by a number that is unique inside one (#47053). */
  numbersIn?: RowCompany;
}

/** The faults of a document, thrown out of its transaction so that everything it wrote is undone. */
class DocumentRefusal extends Error {
  constructor(readonly faults: ImportRowResult[]) {
    super('The document was refused');
    this.name = 'DocumentRefusal';
  }
}

/** The lines were refused together, and nothing says which one: the document is written again, line by line. */
class LineUntold extends Error {
  constructor(readonly fault: unknown) {
    super('No line was named');
    this.name = 'LineUntold';
  }
}

/** Every write was made and the commit failed. */
class CommitFailure extends Error {
  constructor(readonly fault: unknown) {
    super('The document was not committed');
    this.name = 'CommitFailure';
  }
}

/** PostgreSQL refuses every statement after one that failed: nothing more can be learnt in this transaction. */
function isTransactionAborted(error: unknown): boolean {
  for (let e = error as { code?: unknown; message?: unknown; cause?: unknown } | undefined, n = 0; e && n < 5; e = e.cause as typeof e, n++) {
    if (e.code === '25P02' || /current transaction is aborted/i.test(String(e.message ?? ''))) return true;
  }
  return false;
}

/** `data` in two parts: the values that put the record into one of its object's closed states (ADR-0162), and the rest. */
function partClosing(data: Readonly<Record<string, any>>, closedStates: unknown): { open: Record<string, any>; closing: Record<string, any> } {
  const closed = (closedStates ?? {}) as Record<string, unknown>;
  const closes = ([field, value]: [string, unknown]) => Array.isArray(closed[field]) && (closed[field] as unknown[]).includes(value);
  const all = Object.entries(data);
  return { open: Object.fromEntries(all.filter((e) => !closes(e))), closing: Object.fromEntries(all.filter(closes)) };
}

/** One cell as two rows of a file are compared by it. */
const cellText = (value: unknown): string => (typeof value === 'string' ? value.trim() : JSON.stringify(value) ?? '');

/** What a dry run may say about a line whose document it cannot see: what no value of the document can change. */
const LINE_FINDINGS: ReadonlySet<string> = new Set<string>([
  ...FieldErrorCode.options.filter((code) => code !== 'rule_violation' && code !== 'invalid_transition'),
  'PERMISSION_DENIED',
]);

/** Import documents with their lines. Every option means what it means to `runImport`. */
export function runDocumentImport(opts: RunDocumentImportOptions): Promise<ImportDocumentSummary> {
  // [#48372] As `runImport`: each new owner is asked about once.
  return askingOwnersOnce(() => runDocuments(opts));
}

/** The body of {@link runDocumentImport}. */
async function runDocuments(opts: RunDocumentImportOptions): Promise<ImportDocumentSummary> {
  const {
    p, objectName, environmentId, context, rows, metaMap, filled, lines, unit, documentLabel, closedStates, translate, deleteLines,
    writeMode, matchFields, dryRun, nullValues, onProgress, shouldCancel, shouldStop, onBeforeCreate,
  } = opts;
  const blankKeyFields = opts.blankKeyFields ?? [];
  const keySets = matchFields.length > 0 ? [matchFields] : [];
  const progressEvery = Math.max(1, opts.progressEvery ?? 200);
  const cells = createImportCoercion(opts);
  const environment = environmentId ? { environmentId } : {};
  const baseContext = importWriteContext(opts);
  // [#47053] The cells that name a record by a number that is unique inside a company.
  const references = new CompanyReferences(opts, cells, cells.numbers, metaMap, baseContext);
  const lineReferences = new CompanyReferences({ p, objectName: lines.objectName, environmentId }, cells, cells.numbers, lines.metaMap, baseContext);
  /** The cells of a document's row, read before its turn in the company a create of `source` would get. */
  const readHead = async (cellsOf: Record<string, any>, source: Record<string, any> = cellsOf, own?: OpenRow): Promise<Awaited<ReturnType<typeof coerceRow>>> => {
    own ??= await references.open(cellsOf, source);
    if (own.waiting.size === 0) return own.read;
    const whole = cellsOf === source ? own : await references.open(source, source, { ahead: true });
    await references.settle([whole]);
    own.company = whole.company;
    return references.close(own, { ahead: true });
  };
  const contextFor = (ctx: any, kept: Record<string, string[]>) => (Object.keys(kept).length > 0 ? { ...ctx, keptOptionValues: kept } : ctx);

  // ── What a refused row says ────────────────────────────────────────────
  const say = (messageKey: string, label: string, params: Record<string, unknown> = {}, field?: string): string =>
    renderValidationMessage({ messageKey, label, params, ...(field ? { field } : {}) }, { locale: context?.locale, translate });
  const labelOf = (f: string): string => metaMap.get(f)?.label?.trim() || f;
  const failed = (row: number, code: string, error: string, field?: string): ImportRowResult =>
    ({ row: row + 1, ok: false, action: 'failed', ...(field ? { field } : {}), code, error });
  const invalid = (row: number, error: string): ImportRowResult => failed(row, 'DOCUMENT_ROWS_INVALID', error);
  const rowList = (at: readonly number[]): string =>
    at.slice(0, NAMED_ROWS).map((i) => i + 1).join(', ') + (at.length > NAMED_ROWS ? ', …' : '');
  const cellFaults = (row: number, errors: Awaited<ReturnType<typeof coerceRow>>['errors']): ImportRowResult => ({
    ...failed(row, errors[0]!.code, errors[0]!.message, errors[0]!.field),
    errors: errors.map(reportedCellError),
  });
  /** Why the stored document could not be told: the row codes and sentences `runImport` uses. */
  const matchFault = (row: number, found: Awaited<ReturnType<typeof findExisting>>): ImportRowResult | undefined => {
    const names = (fields: readonly string[], by = ', ') => [fields.map(labelOf).join(by), {}, fields.join(by)] as const;
    switch (found.match) {
      case 'blank': return failed(row, 'BLANK_MATCH_KEY', say('import_blank_match_key', ...names(matchFields, ' + ')));
      case 'ambiguous': return failed(row, 'AMBIGUOUS_MATCH', say('import_ambiguous_match', ...names(found.keySet, ' + ')));
      case 'non_scalar': {
        const fields = found.nonScalarFields ?? [];
        return failed(row, 'NON_SCALAR_MATCH_KEY', say('import_non_scalar_match_key', ...names(fields)), fields[0]);
      }
      case 'inexact': {
        const { messageKey, fields } = inexactKeyRefusal(found.inexactFields ?? [], (f) => metaMap.get(f)?.type);
        return failed(row, 'INEXACT_MATCH_KEY', say(messageKey, ...names(fields)), fields[0]);
      }
      default: return undefined;
    }
  };

  // ── The counts ─────────────────────────────────────────────────────────
  const results: ImportRowResult[] = new Array(rows.length);
  const documents = { total: 0, created: 0, updated: 0, skipped: 0, failed: 0 };
  const lineCounts = { created: 0, deleted: 0 };
  const counts = { ok: 0, created: 0, updated: 0, skipped: 0, errors: 0 };
  let processed = 0;
  let cancelled = false;
  const report = (row: number, result: ImportRowResult): void => {
    results[row] = result;
    processed++;
    if (result.action === 'failed') counts.errors++;
    else { counts[result.action]++; if (result.action !== 'skipped') counts.ok++; }
  };
  const reportDocument = (doc: ImportedDocument, action: ImportAction, of: (row: number) => ImportRowResult): void => {
    documents[action]++;
    for (const row of doc.rows) report(row, of(row));
  };
  const reportRefused = (doc: ImportedDocument, faults: ImportRowResult[]): void => {
    const own = new Map(faults.map((f) => [f.row - 1, f]));
    const at = rowList([...own.keys()].sort((a, b) => a - b));
    reportDocument(doc, 'failed', (row) => own.get(row)
      ?? failed(row, 'DOCUMENT_REFUSED', say('import_document_refused', documentLabel, { rows: at })));
  };

  // ── Which company a document is matched in ─────────────────────────────
  let target: MatchTarget | undefined;
  const matchTarget = async (): Promise<MatchTarget> => target ??= await loadMatchTarget(opts, keySets);
  /** The first row of the document that wrote each record (`ImportedDocument.names`): no later one writes it again. */
  const writtenBy = new Map<string, number>();
  /** `undefined` where the key is not unique inside a company, or the row leaves it blank. */
  const companyOf = async (data: Record<string, any>): Promise<string | null | undefined> =>
    ((await matchTarget()).isCompanyKey(matchFields) && keySetOf(keySets, data, blankKeyFields)
      ? (await companiesOfRows(opts, [data], baseContext))[0] : undefined);
  /** The same of a row of the file, and what it was read as; `undefined` too where its key or a lookup of it cannot be read: {@link prepare} says why. */
  const companyIn = async (cellsOf: Record<string, any>): Promise<Pick<ImportedDocument, 'company' | 'before'>> => {
    if (!(await matchTarget()).isCompanyKey(matchFields)) return {};
    const before = await references.open(cellsOf).catch(() => undefined);
    const read = before && await readHead(cellsOf, cellsOf, before).catch(() => undefined);
    if (!read || read.errors.some((e) => matchFields.includes(e.field) || metaMap.get(e.field)?.reference !== undefined)) return {};
    return { before, company: await companyOf(read.data).catch(() => undefined) };
  };

  // ── Which rows are one document ────────────────────────────────────────
  const groupRows = async (): Promise<ImportedDocument[]> => {
    const found: ImportedDocument[] = [];
    const places = new Map<string, ImportedDocument[]>();
    let current: { doc: ImportedDocument; cells: string; key: string | undefined; named: boolean } | undefined;
    const start = (cellsOf: string, key: string | undefined, named: boolean, { company, before }: Pick<ImportedDocument, 'company' | 'before'> = {}): void => {
      const doc: ImportedDocument = { rows: [], lines: [], repeats: [], faults: [], ...(company === undefined ? {} : { company, before }) };
      found.push(doc);
      current = { doc, cells: cellsOf, key, named };
      if (key === undefined) return;
      const place = company === undefined ? key : JSON.stringify([key, company]);
      const same = places.get(place);
      if (same) same.push(doc); else places.set(place, [doc]);
    };
    /** Does row `i`, which repeats the key of the document above, belong to another company? Its blank cells say what the document says. */
    const isOfAnotherCompany = async (i: number): Promise<boolean> => {
      const { company, rows: [first] } = current!.doc;
      if (company === undefined) return false;
      const own = Object.entries(rows[i]!).filter(([f, v]) => !isBlank(v, nullValues) && cellText(v) !== cellText(rows[first!]![f]));
      if (own.length === 0) return false;
      const { company: theirs } = await companyIn({ ...rows[first!]!, ...Object.fromEntries(own) });
      return theirs !== undefined && theirs !== company;
    };
    for (let i = 0; i < rows.length; i++) {
      if (!filled[i] && !lines.filled[i]) {
        // No cell of the mapping is filled: neither a document nor a line.
        report(i, { row: i + 1, ok: true, action: 'skipped' });
        continue;
      }
      if (!filled[i]) {
        if (!current) start('', undefined, false);
        if (!current!.named) current!.doc.faults.push(invalid(i, say('import_document_no_head', documentLabel)));
      } else if (keySets.length === 0) {
        // No key: the row repeats the document above, cell by cell, or starts one.
        const first = current?.named ? rows[current.doc.rows[0]!]! : undefined;
        const repeats = first && Object.entries(rows[i]!).every(([f, v]) => isBlank(v, nullValues) || cellText(v) === cellText(first[f]));
        if (repeats) current!.doc.repeats.push(i); else start('', undefined, true);
      } else {
        const own = Object.fromEntries(matchFields.map((f) => [f, rows[i]![f]]));
        const text = JSON.stringify(matchFields.map((f) => cellText(own[f])));
        if (current?.named && text === current.cells && !await isOfAnotherCompany(i)) {
          current.doc.repeats.push(i);
        } else {
          const read = await readHead(own, rows[i]!).catch(() => undefined);
          const set = read && read.errors.length === 0 ? keySetOf(keySets, read.data, blankKeyFields) : undefined;
          // A key whose cells cannot be read is still one key wherever it is written.
          const key = set ? `is:${JSON.stringify(set.map((f) => read!.data[f] ?? null))}`
            : read && read.errors.length === 0 ? undefined : `as:${text}`;
          if (key !== undefined && current?.named && key === current.key && !await isOfAnotherCompany(i)) current.doc.repeats.push(i);
          else start(text, key, true, await companyIn(rows[i]!));
        }
      }
      current!.doc.rows.push(i);
      if (lines.filled[i]) current!.doc.lines.push(i);
      if ((i + 1) % progressEvery === 0) await yieldToEventLoop();
    }
    for (const same of places.values()) {
      if (same.length < 2) continue;
      const at = same.map((doc) => doc.rows[0]!);
      const error = say('import_document_split', matchFields.map(labelOf).join(' + '), { object: documentLabel, rows: rowList(at) });
      for (const doc of same) doc.faults.push(invalid(doc.rows[0]!, error));
    }
    for (const doc of found) {
      if (doc.lines.length <= IMPORT_DOCUMENT_MAX_LINES) continue;
      doc.faults.push(invalid(doc.rows[0]!, say('import_document_too_many_lines', documentLabel, { count: doc.lines.length, max: IMPORT_DOCUMENT_MAX_LINES })));
    }
    return found;
  };

  /** The cells of a row that repeats the document, where they are not the same text as in its first row. */
  const readRepeated = async (doc: ImportedDocument, head: ReadRow, theirs: Record<string, any>, row: number): Promise<ReadRow> => {
    if (doc.numbersIn) return references.readIn(doc.numbersIn, theirs, rows[row]);
    const own = await references.open(theirs, rows[row]);
    if (own.waiting.size === 0) return own.read;
    // [#47083] Only this row names the record by such a number: the first one is read, so it says the document's company.
    const stored = writeMode === 'insert' ? undefined : (await find(head, doc.company ?? await companyOf(head.data))).match;
    references.settleAs(own, typeof stored === 'object' ? companyOfRecord(stored) : (await companiesAsFarAsKnown(opts, [head.data], baseContext))[0]);
    return references.close(own);
  };

  /** A row that repeats the document must say the same: one value for a field, or blank after the first. */
  const disagreements = async (doc: ImportedDocument, head: ReadRow): Promise<ImportRowResult[]> => {
    const first = doc.rows[0]!;
    for (const row of doc.repeats) {
      const differs = Object.entries(rows[row]!)
        .filter(([f, v]) => !isBlank(v, nullValues) && cellText(v) !== cellText(rows[first]![f]))
        .map(([f]) => f);
      if (differs.length === 0) continue;
      // Two spellings of one value (a label and its code, two ways to write a day) agree.
      const theirs = Object.fromEntries(differs.map((f) => [f, rows[row]![f]]));
      const read = await readRepeated(doc, head, theirs, row);
      const wrong = differs.filter((f) => read.errors.some((e) => e.field === f) || cellText(read.data[f]) !== cellText(head.data[f]));
      if (wrong.length === 0) continue;
      const error = say('import_document_rows_disagree', wrong.map(labelOf).join(', '), { object: documentLabel, rows: rowList([first, row]) });
      return [invalid(first, error), invalid(row, error)];
    }
    return [];
  };

  // ── One document ───────────────────────────────────────────────────────
  type ReadRow = Awaited<ReturnType<typeof coerceRow>>;
  const find = async (read: ReadRow, company: string | null | undefined) => findExistingIn(company, {
    keySets, data: read.data, inexactFields: read.inexactNumbers, blankKeyFields,
    scope: (await matchTarget()).scope,
    read: async (where, limit) =>
      findRows(await p.findData(importReadRequest({
        object: objectName,
        query: { object: objectName, where, limit },
      }, opts))),
  });

  /** The ids of the lines a stored document has, as far as `ctx` sees them. */
  const storedLines = async (documentId: string, ctx: any): Promise<string[]> => {
    const ids: string[] = [];
    for (;;) {
      const page = findRows(await p.findData(importReadRequest({
        object: lines.objectName,
        query: {
          object: lines.objectName, fields: ['id'], where: { [lines.relationshipField]: documentId },
          orderBy: [{ field: 'id', order: 'asc' }], limit: LINE_PAGE, offset: ids.length,
        },
      }, { environmentId, context: ctx })));
      ids.push(...page.map((r) => String(r.id)));
      if (page.length < LINE_PAGE) return ids;
    }
  };

  interface PreparedDocument {
    head: ReadRow;
    existing: Record<string, any> | undefined;
    lines: Array<{ row: number; read: ReadRow }>;
  }

  /** Read every cell of the document and find the stored one. ⛔ Outside any transaction (see the module header). */
  const prepare = async (doc: ImportedDocument): Promise<PreparedDocument | 'no_match'> => {
    if (doc.faults.length > 0) throw new DocumentRefusal(doc.faults);
    const first = doc.rows[0]!;
    const faults: ImportRowResult[] = [];
    let existing: Record<string, any> | undefined;
    let head: ReadRow | undefined;
    try {
      const open = await references.open(rows[first]!);
      // A cell names another record now than when the file was grouped: the company it was grouped by is out of date.
      if (doc.before && !references.areAlike(doc.before, open)) doc.company = undefined;
      const early = open.waiting.size === 0 || writeMode === 'insert' ? undefined : await references.matchBeforeNumbers(open, {
        sets: keySets, blankKeyFields, isCompanyKey: async () => (await matchTarget()).isCompanyKey,
      }, (data) => find({ ...open.read, data }, undefined));
      if (open.waiting.size > 0 && !open.company) await references.settle([open]);
      doc.numbersIn = open.company;
      head = await references.close(open);
      if (head.errors.length > 0) faults.push(cellFaults(first, head.errors));
      else {
        faults.push(...await disagreements(doc, head));
        if (writeMode === 'insert') {
          // Without its key the document would take the lines below it as one that nobody can name.
          const blank = keySets.length > 0 && !keySetOf(keySets, head.data, blankKeyFields);
          if (blank) faults.push(matchFault(first, { match: 'blank', keySet: [] })!);
        } else {
          const company = doc.company !== undefined ? doc.company : await companyOf(head.data);
          const found = early ?? await find(head, company);
          const fault = matchFault(first, found);
          const stored = typeof found.match === 'object' ? found.match : undefined;
          if (company !== undefined) doc.names = found.names;
          const earlier = doc.names?.map((name) => writtenBy.get(name)).find((row) => row !== undefined);
          if (fault) faults.push(fault);
          else if (earlier !== undefined) {
            faults.push(invalid(first, say('import_document_already_written', matchFields.map(labelOf).join(' + '), { object: documentLabel, rows: earlier + 1 })));
          } else if (stored) {
            existing = stored;
            const own = company === undefined ? head.data : withoutCompany(head.data);
            head = { ...head, data: withoutHeldKey(own, found.keySet, existing, (f) => metaMap.get(f)?.type) };
          }
          else if (writeMode === 'update' && faults.length === 0) return 'no_match';
        }
      }
    } catch (error) {
      faults.push(toFailedResult(first + 1, error, objectName));
    }
    const read: PreparedDocument['lines'] = [];
    const atFault = (row: number, fault: () => ImportRowResult): void => { if (!faults.some((f) => f.row === row + 1)) faults.push(fault()); };
    const opened: Array<{ row: number; line: OpenRow } | { row: number; error: unknown }> = [];
    for (const row of doc.lines) {
      const cellsOf = lines.rows[row]!;
      try {
        // The document is part of what scopes a line's lookups.
        opened.push({ row, line: await lineReferences.open(cellsOf, existing ? { ...cellsOf, [lines.relationshipField]: existing.id } : cellsOf) });
      } catch (error) {
        opened.push({ row, error });
      }
    }
    await lineReferences.settleLines(opened.flatMap((o) => ('line' in o ? [o.line] : [])), {
      field: lines.relationshipField,
      ...(existing ? { id: String(existing.id) } : {}),
      // One whose own cells are refused has no company to go by: none of it is written.
      company: async () => (faults.length > 0 ? undefined : (await companiesAsFarAsKnown(opts, [head!.data], baseContext))[0]),
    });
    for (const one of opened) {
      try {
        if ('error' in one) throw one.error;
        const line = await lineReferences.close(one.line);
        if (line.errors.length > 0) atFault(one.row, () => cellFaults(one.row, line.errors));
        else read.push({ row: one.row, read: line });
      } catch (error) {
        atFault(one.row, () => toFailedResult(one.row + 1, error, lines.objectName));
      }
    }
    if (faults.length > 0) throw new DocumentRefusal(faults);
    return { head: head!, existing, lines: read };
  };

  interface WrittenDocument { id: string | undefined; deleted: number; drops: Map<number, DroppedFieldsEvent[]> }

  /** The option values these rows may keep, together: one call writes them all. */
  const keptOf = (some: PreparedDocument['lines']): Record<string, string[]> => {
    const kept: Record<string, string[]> = {};
    for (const { read } of some) for (const [f, values] of Object.entries(read.keptOptionValues)) kept[f] = [...new Set([...(kept[f] ?? []), ...values])];
    return kept;
  };

  /** The document's own values, and those that wait for its lines. A historical import is the system's, whom the lock does not bind. */
  const headParts = ({ head, lines: newLines }: PreparedDocument) =>
    (newLines.length > 0 && !opts.treatAsHistorical ? partClosing(head.data, closedStates) : { open: { ...head.data }, closing: {} });

  /**
   * Write one document in the transaction `ctx` belongs to; its faults are thrown, so that all of it
   * is undone. With `together`, many lines go to the engine in one call, each with its own answer.
   */
  const write = async (doc: ImportedDocument, prepared: PreparedDocument, ctx: any, together: boolean): Promise<WrittenDocument> => {
    const { head, existing, lines: newLines } = prepared;
    const first = doc.rows[0]!;
    const faults: ImportRowResult[] = [];
    const drops: WrittenDocument['drops'] = new Map();
    const dropped = (row: number, events: readonly DroppedFieldsEvent[] | undefined): void => {
      if (events?.length) drops.set(row, [...(drops.get(row) ?? []), ...events]);
    };
    /** Run one write; `false` when nothing after it can be judged. */
    const step = async (row: number, object: string, run: () => Promise<void>): Promise<boolean> => {
      try {
        await run();
        return true;
      } catch (error) {
        if (defaultIsTransientError(error)) throw error; // the whole document is tried again
        if (faults.length > 0 && isTransactionAborted(error)) return false;
        // One line per row: a row that brings the document and a line names the first of the two.
        if (!faults.some((f) => f.row === row + 1)) faults.push(toFailedResult(row + 1, error, object));
        return !isTransactionAborted(error);
      }
    };
    const settle = (): void => { if (faults.length > 0) throw new DocumentRefusal(faults); };

    let id = existing ? String(existing.id) : undefined;
    const writeHead = (data: Record<string, any>) => step(first, objectName, async () => {
      const headContext = contextFor(ctx, head.keptOptionValues);
      if (id !== undefined) {
        dropped(first, responseDrops(await p.updateData({ object: objectName, id, data, context: headContext, ...environment })));
        return;
      }
      if ((data.id == null || data.id === '') && doc.newId) data.id = doc.newId;
      const answer = await p.createData({ object: objectName, data, context: headContext, ...environment });
      id = extractRecordId(answer);
      dropped(first, responseDrops(answer));
    });

    let deleted = 0;
    if (existing && newLines.length > 0) {
      // One that a row rule hides from the caller is read too, or it would stay beside the new
      // ones. It is deleted as the caller below, and so refuses the document.
      const all = { ...ctx, isSystem: true };
      await step(first, lines.objectName, async () => {
        let stored = await storedLines(id!, all);
        deleted = stored.length;
        while (deleteLines && stored.length > 0) {
          const some = stored.splice(0, LINE_PAGE);
          // Lines the caller may not delete are passed over, not refused. Deleted by id below, they say why.
          if (await deleteLines(some, ctx) !== some.length) { stored = await storedLines(id!, all); break; }
        }
        for (const line of stored) await p.deleteData({ object: lines.objectName, id: line, context: ctx, ...environment });
      });
      settle();
    }
    const { open, closing } = headParts(prepared);
    await writeHead(open);
    settle();
    const lineOf = (read: ReadRow) => ({ ...read.data, [lines.relationshipField]: id });
    for (let at = 0; together && at < newLines.length; at += LINE_PAGE) {
      const some = newLines.slice(at, at + LINE_PAGE);
      let outcomes: Awaited<ReturnType<NonNullable<ImportProtocolLike['insertManyData']>>>['outcomes'];
      try {
        ({ outcomes } = await p.insertManyData!({
          object: lines.objectName, records: some.map(({ read }) => lineOf(read)), context: contextFor(ctx, keptOf(some)), ...environment,
        }));
      } catch (error) {
        throw defaultIsTransientError(error) ? error : new LineUntold(error);
      }
      const refused = outcomes.flatMap(({ ok, error }) => (ok ? [] : [error]));
      const lost = refused.find((error) => defaultIsTransientError(error));
      if (lost) throw lost;
      if (outcomes.length !== some.length || (refused.length > 0 && refused.every(isTransactionAborted))) throw new LineUntold(refused[0]);
      outcomes.forEach(({ ok, error, droppedFields }, i) => {
        const { row } = some[i]!;
        if (ok) dropped(row, droppedFields);
        else if (!isTransactionAborted(error) && !faults.some((f) => f.row === row + 1)) faults.push(toFailedResult(row + 1, error, lines.objectName));
      });
      if (refused.some(isTransactionAborted)) break;
    }
    for (const { row, read } of together ? [] : newLines) {
      const goesOn = await step(row, lines.objectName, async () => {
        const answer = await p.createData({
          object: lines.objectName, data: lineOf(read),
          context: contextFor(ctx, read.keptOptionValues), ...environment,
        });
        dropped(row, responseDrops(answer));
      });
      if (!goesOn) break;
    }
    settle();
    if (Object.keys(closing).length > 0) await writeHead(closing);
    settle();
    return { id, deleted, drops };
  };

  /** Open the document's transaction, and try again as a whole when the connection failed before the commit. */
  const store = (
    doc: ImportedDocument, prepared: PreparedDocument, together = typeof p.insertManyData === 'function',
  ): Promise<WrittenDocument> => withTransientRetry(async () => {
    let written: WrittenDocument | undefined;
    try {
      return await unit(baseContext, async (ctx) => (written = await write(doc, prepared, ctx, together)));
    } catch (error) {
      if (error instanceof LineUntold) return store(doc, prepared, false);
      // Every write was made: the totals or the commit failed, and a commit is never sent twice.
      throw written ? new CommitFailure(error) : error;
    }
  }, { isTransientError: (error) => !(error instanceof CommitFailure) && !(error instanceof DocumentRefusal) && defaultIsTransientError(error) });

  // ── The dry run ────────────────────────────────────────────────────────
  const verdictsOf = async (object: string, data: Array<Record<string, any>>, mode: 'insert' | 'update', kept: Record<string, string[]>) => {
    if (typeof p.validateData !== 'function') return data.map(() => undefined);
    const answer: ValidateDataResponse = await p.validateData({ object, data, mode, context: contextFor(baseContext, kept), ...environment });
    return data.map((_, i) => answer?.results?.[i]);
  };
  const findingFault = (row: number, errors: readonly ValidateDataIssue[]): ImportRowResult => failed(
    row, errors[0]?.code ?? 'VALIDATION_FAILED',
    errors.map((f) => (f.message?.trim() ? f.message : `${f.field} (${f.code})`)).join('; ') || 'Validation failed', errors[0]?.field,
  );
  /** A blank field is the line's own fault only where every line must fill it. */
  const isLineFinding = (f: ValidateDataIssue): boolean => f.field !== lines.relationshipField && LINE_FINDINGS.has(f.code)
    && (f.code !== 'required' || lines.requiredFields.has(f.field));

  const preview = async (doc: ImportedDocument, prepared: PreparedDocument): Promise<WrittenDocument & { warnings: Map<number, ValidateDataIssue[]> }> => {
    const { head, existing, lines: newLines } = prepared;
    const first = doc.rows[0]!;
    const faults: ImportRowResult[] = [];
    const warnings = new Map<number, ValidateDataIssue[]>();
    const drops: WrittenDocument['drops'] = new Map();
    const note = (row: number, found: readonly ValidateDataIssue[] | undefined, events: readonly DroppedFieldsEvent[] | undefined): void => {
      if (found?.length) warnings.set(row, [...(warnings.get(row) ?? []), ...found]);
      if (events?.length) drops.set(row, [...(drops.get(row) ?? []), ...events]);
    };
    try {
      const data = existing ? { ...head.data, id: existing.id } : headParts(prepared).open;
      const [verdict] = await verdictsOf(objectName, [data], existing ? 'update' : 'insert', head.keptOptionValues);
      if (verdict && !verdict.valid) faults.push(findingFault(first, verdict.errors));
      note(first, verdict?.warnings, verdict?.droppedFields);
    } catch (error) {
      faults.push(toFailedResult(first + 1, error, objectName));
    }
    const judge = async (some: PreparedDocument['lines']): Promise<void> => {
      let verdicts: Awaited<ReturnType<typeof verdictsOf>>;
      try {
        verdicts = await verdictsOf(
          lines.objectName, some.map(({ read }) => (existing ? { ...read.data, [lines.relationshipField]: existing.id } : read.data)), 'insert', keptOf(some),
        );
      } catch (error) {
        // A line the engine refuses outright answers for itself, not for the others.
        if (some.length > 1) { for (const one of some) await judge([one]); return; }
        const row = some[0]!.row;
        if (!faults.some((f) => f.row === row + 1)) faults.push(toFailedResult(row + 1, error, lines.objectName));
        return;
      }
      some.forEach(({ row }, i) => {
        const verdict = verdicts[i];
        const errors = verdict?.errors.filter(isLineFinding) ?? [];
        if (errors.length > 0 && !faults.some((f) => f.row === row + 1)) faults.push(findingFault(row, errors));
        note(row, verdict?.warnings?.filter(isLineFinding), verdict?.droppedFields);
      });
    };
    for (let at = 0; at < newLines.length; at += LINE_PAGE) await judge(newLines.slice(at, at + LINE_PAGE));
    if (faults.length > 0) throw new DocumentRefusal(faults);
    const deleted = existing && newLines.length > 0 ? (await storedLines(String(existing.id), context)).length : 0;
    if (newLines.length > 0) {
      note(first, [{ field: lines.relationshipField, code: 'judged_on_import', message: say('import_document_judged_on_import', documentLabel) }], undefined);
    }
    return { id: existing ? String(existing.id) : undefined, deleted, drops, warnings };
  };

  // ── The import ─────────────────────────────────────────────────────────
  // An undo takes back what the import created. It cannot put back lines that
  // were replaced, so an import that changed a stored document keeps no log.
  // The log is emptied before the first such write, and stored so: an import
  // that is cut off right after it must not be undone in part.
  let undo: ImportUndoLog | undefined = opts.captureUndo && !dryRun ? opts.undoLog ?? { created: [], updated: [] } : undefined;
  let announced = 0;
  const withoutUndo = async <T>(change: () => Promise<T>): Promise<T> => {
    const log = undo;
    if (!log) return change();
    const kept = log.created.splice(0);
    announced = 0;
    await onBeforeCreate?.([], false);
    try {
      const changed = await change();
      undo = undefined;
      return changed;
    } catch (error) {
      // Refused whole, so nothing was changed; a commit without an answer may have been.
      if (error instanceof CommitFailure) undo = undefined; else log.created.push(...kept);
      throw error;
    }
  };

  const importDocument = async (doc: ImportedDocument): Promise<void> => {
    try {
      const prepared = await prepare(doc);
      if (prepared === 'no_match') {
        reportDocument(doc, 'skipped', (row) => ({ row: row + 1, ok: true, action: 'skipped', code: 'NO_MATCH' }));
        return;
      }
      const action = prepared.existing ? 'updated' : 'created';
      if (!dryRun) {
        cells.numbers.noteWrite(lines.objectName, prepared.lines.map(({ read }) => read.data));
        cells.numbers.noteWrite(objectName, [prepared.head.data]);
      }
      const { id, deleted, drops, warnings } = dryRun ? await preview(doc, prepared)
        : { ...await (prepared.existing ? withoutUndo(() => store(doc, prepared)) : store(doc, prepared)), warnings: undefined };
      if (undo && !prepared.existing && id) undo.created.push(id);
      if (doc.names) for (const name of id ? [...doc.names, id] : doc.names) writtenBy.set(name, doc.rows[0]!);
      lineCounts.created += prepared.lines.length;
      lineCounts.deleted += deleted;
      reportDocument(doc, action, (row) => ({
        row: row + 1, ok: true, action, ...(id ? { id } : {}),
        ...(warnings?.has(row) ? { warnings: warnings.get(row)! } : {}),
        ...rowDrops(drops.get(row)),
      }));
    } catch (error) {
      if (error instanceof DocumentRefusal) return reportRefused(doc, error.faults);
      const fault = error instanceof CommitFailure ? error.fault : error;
      if (error instanceof CommitFailure && isAnswerMissing(fault, objectName)) {
        const unknown = say('import_document_outcome_unknown', documentLabel);
        return reportDocument(doc, 'failed', (row) => failed(row, 'IMPORT_ROW_OUTCOME_UNKNOWN', unknown));
      }
      reportRefused(doc, [toFailedResult(doc.rows[0]! + 1, fault, objectName)]);
    }
  };

  const progress = () => ({
    processed, total: rows.length, created: counts.created, updated: counts.updated, skipped: counts.skipped, errors: counts.errors,
  });
  const found = await groupRows();
  documents.total = found.length;
  // A document gets its id before it is written, so an import that is cut off can still name what it may have created.
  const databaseMakesKey = !dryRun && await p.databaseMakesKey?.({ object: objectName, ...(context ? { context } : {}), ...environment }).catch(() => false) === true;
  if (!dryRun && !databaseMakesKey && !await importRowOwesId(p, objectName)) {
    const ids = await newRowIds(p, { object: objectName, count: found.length, ...(context ? { context } : {}), ...environment });
    found.forEach((doc, i) => { doc.newId = ids[i]!; });
  }

  let reported = processed;
  for (let n = 0; n < found.length; n++) {
    if (shouldStop?.()) { cancelled = true; break; }
    if (undo && onBeforeCreate && announced === 0) {
      const next: ImportedDocument[] = [];
      for (let size = 0; n + announced < found.length && size < progressEvery; announced++) {
        next.push(found[n + announced]!);
        size += found[n + announced]!.rows.length;
      }
      const named = next.filter((doc) => doc.newId && isBlank(rows[doc.rows[0]!]!.id));
      await onBeforeCreate(named.map((doc) => doc.newId!), named.length < next.length);
    }
    await importDocument(found[n]!);
    if (announced > 0) announced--;
    if (processed - reported < progressEvery && n < found.length - 1) { await yieldToEventLoop(); continue; }
    reported = processed;
    announced = 0; // the caller takes the announced ids as answered here
    await onProgress?.(progress());
    // Yield BEFORE the flag is read: a cancel can only set it once its handler gets event-loop time.
    await yieldToEventLoop();
    if (n < found.length - 1 && await shouldCancel?.()) { cancelled = true; break; }
  }
  if (found.length === 0) await onProgress?.(progress());

  const reports = results.filter((r): r is ImportRowResult => r !== undefined);
  return {
    ...progress(), ok: counts.ok, results: reports, cancelled, documents, lines: lineCounts,
    ...(undo ? { undoLog: undo } : {}),
  };
}
