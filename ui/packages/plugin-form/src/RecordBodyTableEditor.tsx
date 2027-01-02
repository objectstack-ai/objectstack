/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * RecordBodyTableEditor — a record page's master-detail body table in the
 * page's EDIT STATE: the child rows as editable lines (add / edit / remove),
 * saved together with the record's own fields in ONE batch by the page host.
 *
 * The record page draws its body tables as `record:related_list` nodes. In its
 * edit state the host draws this editor in each one's place and owns the
 * save: the editor holds its rows, and hands the host a snapshot (rows, the rows as
 * loaded, the child schema) through {@link RecordEditSessionContext}. The host
 * folds the record's field draft and every table's snapshot into one
 * `POST /api/v1/batch` with {@link buildRecordEditBatch} — the same
 * `buildMasterDetailEditBatch` construction `MasterDetailForm` and
 * `LineItemsPanel` persist through, so a line is diffed into
 * create / update / delete exactly as the edit form diffs it.
 *
 * The pieces are `MasterDetailForm`'s: the `LineItemsField` grid, the child
 * columns `deriveDetail` derives, the field rights of a line
 * (`lineFieldAccess`) and the add / remove rows of the
 * affordance-to-grant map (`relatedNew` / `relatedRowDelete`), so the lines
 * edit here as they edit in the form.
 *
 * ⚖️ The server is the validation authority on the record page (the inline
 * surface's ruling, `InlineEditSaveBar`): nothing here evaluates a rule. A
 * refused batch is PRESENTED — {@link attributeRecordEditRefusal} places each
 * reason the server named on the record's field or on the line whose write
 * carried that field.
 */

import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BatchTransactionOperation, GridFieldMetadata } from '@object-ui/types';
import { relatedCreateVisible, resolveAffordance, type SchemaLike } from '@object-ui/core';
import { computeRow, lineAmountRefusals, LineItemsField, preloadGridField, lookupAutofillByField, columnHelpByField, useBooleanValueLabel, type GridColumn, type LineAmountRefusal } from '@object-ui/fields';
import { cn } from '@object-ui/components';
import { useLocalization } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import {
  declaredUserMessage,
  extractFieldErrors,
  extractWriteErrorMessage,
  useInlineEdit,
  usePredicateScope,
  useRecordContext,
} from '@object-ui/react';
import { buildMasterDetailEditBatch, closesRecord, idOf, isBlankRow, type ChildSchema, type MasterDetailEditOptions } from './masterDetailTx';
import { fieldWriteGate, lineFieldAccess, type FieldWritePrincipal } from './fieldWriteGate';
import { servedAmountField, servedColumns } from './servedColumns';
import { deriveDetail, lockColumnsByParentHandLock, offGridAmountColumns, offGridDependentColumns, parentHandLockHolds } from './deriveMasterDetail';
import { schemaDefaultValues } from './schemaDefaults';
import { settleRows } from './computedRowCells';
import { useCreateDefaultsFacts } from './useComputedDefaultsSource';
import { underLineHeader } from './lineHeader';
import { currencyFieldDefsOf, followedColumnCurrencies, lineColumnCurrencies, parentCurrencyFieldsOf } from './parentCurrencyColumns';
import { useFormChromeTranslation } from './formChrome';

/**
 * The marks this editor draws on each reason listed under its table: a line's
 * reason carries {@link BODY_TABLE_ROW_ERROR_ATTR} (the line's position), a
 * reason about the whole table {@link BODY_TABLE_ERROR_ATTR}. `@object-ui/plugin-detail`
 * finds the reasons a refused save left by these names (its
 * `BODY_TABLE_ERROR_SELECTOR`); a test in `@object-ui/app-shell` pins the two together.
 */
export const BODY_TABLE_ROW_ERROR_ATTR = 'data-body-table-row-error';
export const BODY_TABLE_ERROR_ATTR = 'data-body-table-error';

/** One reason the server gave about one line of a body table. */
export interface BodyTableRowError {
  /** The line's position in the table as drawn, from 0. */
  row: number;
  /** The child field the reason names, when it names one. */
  field?: string;
  message: string;
}

/** What a body-table editor hands the host at save time. */
export interface BodyTableSnapshot {
  childObject: string;
  relationshipField: string;
  rows: Record<string, any>[];
  original: Record<string, any>[];
  childSchema: ChildSchema;
  /** Who saves: the batch leaves out the line fields this person may not write (objectstack#44719). */
  perms?: FieldWritePrincipal | null;
}

/** One body-table editor, as the host's session sees it. */
export interface BodyTableEditHandle {
  /** The relationship id, `child.fk`. */
  id: string;
  /** `null` while the table's rows or schema are still loading — the host does not save then. */
  snapshot(): BodyTableSnapshot | null;
  /**
   * The amounts that hold up a save: more decimal places than their currency
   * has (objectstack#48064). The grid says each under its own line.
   */
  refusedAmounts(): LineAmountRefusal[];
  /** Show (or clear, with `null`) the server's reasons about this table's lines. */
  setErrors(rows: BodyTableRowError[] | null, table?: string[] | null): void;
}

/** The host's edit session, read by every body-table editor under it. */
export interface RecordEditSession {
  /** Register an editor; the returned function unregisters it. */
  register(handle: BodyTableEditHandle): () => void;
  /** An editor's lines moved away from (or back to) what it loaded. */
  reportDirty(id: string, dirty: boolean): void;
  /** A save is in flight: every editor takes no input. */
  saving: boolean;
}

export const RecordEditSessionContext = React.createContext<RecordEditSession | null>(null);

/** Who wrote each operation of a record edit batch, by operation index. */
export type RecordEditOpOwner = { kind: 'parent' } | { kind: 'row'; table: string; row: number };

/**
 * The ONE batch of a record-page save: the record's field draft (an update of
 * only the edited keys) and every body table's lines diffed into
 * create / update / delete — `buildMasterDetailEditBatch`, table by table, so
 * each op can be traced back to the line it came from ({@link RecordEditOpOwner}).
 *
 * The record's update is op 0, unless the draft puts the record into one of
 * its object's closed states (`options.closedStates`, judged by `closesRecord`
 * as the master-detail form judges it): then it is the LAST op, after every
 * line write. [ADR-0162 D4] Inside the batch's one transaction each write meets
 * the record as stored when it arrives, so a line write after the closing
 * update would meet a closed record and the whole save would be refused. Read
 * the record's op by its owner (`{ kind: 'parent' }`), never by its index.
 */
export function buildRecordEditBatch(
  parentObject: string,
  parentId: string,
  parentDraft: Record<string, any>,
  tables: ReadonlyArray<{ id: string } & BodyTableSnapshot>,
  options: MasterDetailEditOptions = {},
): { ops: BatchTransactionOperation[]; owners: RecordEditOpOwner[] } {
  const parentOp: BatchTransactionOperation = buildMasterDetailEditBatch(parentObject, parentId, parentDraft, [])[0];
  const closing = closesRecord(parentDraft, options.closedStates);
  const ops: BatchTransactionOperation[] = closing ? [] : [parentOp];
  const owners: RecordEditOpOwner[] = closing ? [] : [{ kind: 'parent' }];
  for (const t of tables) {
    const tableOps = buildMasterDetailEditBatch(parentObject, parentId, {}, [t]).slice(1);
    // Rows are traced back by id (update / delete) or by position among the
    // id-less rows (create): the builder emits creates first, in row order,
    // skipping blank rows; then updates; then deletes.
    const createRows = t.rows
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => !idOf(r) && !isBlankRow({ ...r, [t.relationshipField]: parentId }, t.relationshipField));
    let createCursor = 0;
    for (const op of tableOps) {
      let row = -1;
      if (op.action === 'create') {
        row = createRows[createCursor++]?.i ?? -1;
      } else if (op.id != null) {
        row = t.rows.findIndex((r) => idOf(r) === String(op.id));
      }
      ops.push(op);
      owners.push({ kind: 'row', table: t.id, row });
    }
  }
  if (closing) {
    ops.push(parentOp);
    owners.push({ kind: 'parent' });
  }
  return { ops, owners };
}

/** How a refused record-edit batch reads, placed on the field or line it is about. */
export interface RecordEditRefusal {
  /** Reasons about the record's own fields, by field name. */
  fieldErrors: Record<string, string> | null;
  /** Reasons about body-table lines, by table id. */
  rowErrors: Record<string, BodyTableRowError[]>;
  /** Reasons about a table that no single line carries, by table id. */
  tableErrors: Record<string, string[]>;
  /** The summary line for the whole save: the sentence the server marked for the person, else its text. */
  message: string;
}

/**
 * Place a refused batch's reasons (objectui#6868: presented, never
 * re-derived). The batch answers ONE error for the transaction and does not
 * say which operation raised it, so each reason the server attributes to a
 * field is placed by the operations that WROTE that field: on the record when
 * only the record's update carries it, on a line when exactly one line's write
 * carries it, and on its table when several lines of one table do. A reason
 * that names no field (a lock, a permission refusal) stays the summary.
 *
 * The summary is the server's own sentence for the person where the refusal
 * carries one (`declaredUserMessage`, the reader the New and Edit forms ask
 * first), so one refusal reads the same on the page and in the form.
 */
export function attributeRecordEditRefusal(
  err: unknown,
  ops: ReadonlyArray<BatchTransactionOperation>,
  owners: ReadonlyArray<RecordEditOpOwner>,
): RecordEditRefusal {
  const message = declaredUserMessage(err) ?? extractWriteErrorMessage(err) ?? (err instanceof Error ? err.message : String(err));
  const out: RecordEditRefusal = { fieldErrors: null, rowErrors: {}, tableErrors: {}, message };
  const fields = extractFieldErrors(err);
  if (!fields) return out;
  const parentFields: Record<string, string> = {};
  for (const { field, message: reason } of fields) {
    const carriers = ops
      .map((op, i) => ({ op, owner: owners[i] }))
      .filter(({ op }) => op.action !== 'delete' && op.data && Object.prototype.hasOwnProperty.call(op.data, field));
    const rows = carriers.filter((c) => c.owner?.kind === 'row') as Array<{ op: BatchTransactionOperation; owner: { kind: 'row'; table: string; row: number } }>;
    const parent = carriers.some((c) => c.owner?.kind === 'parent');
    if (rows.length === 0) {
      // Only the record writes it — or nothing does, and the record is still
      // the best place: its fields are the page's inputs.
      parentFields[field] = reason;
      continue;
    }
    if (parent) parentFields[field] = reason;
    const tables = new Set(rows.map((r) => r.owner.table));
    if (rows.length === 1 && rows[0].owner.row >= 0) {
      const { table, row } = rows[0].owner;
      (out.rowErrors[table] ??= []).push({ row, field, message: reason });
    } else {
      for (const table of tables) (out.tableErrors[table] ??= []).push(reason);
    }
  }
  out.fieldErrors = Object.keys(parentFields).length > 0 ? parentFields : null;
  return out;
}

export interface RecordBodyTableEditorProps {
  /** The child object of the body table. */
  objectName: string;
  /** The child's master-detail FK back to the record. */
  relationshipField: string;
  /** The table's heading, as the read-mode table drew it. */
  title?: string;
}

/** Lines read for one table — the window `LineItemsPanel` and `MasterDetailForm` read. */
const BODY_TABLE_EDIT_LIMIT = 500;

/**
 * The editor itself. Reads the record (parent) and the data source from
 * `RecordContextProvider` (as the page's related lists do), and the session from
 * {@link RecordEditSessionContext}; with no session it renders nothing — it is
 * a part of the record page's edit state, never a standalone block.
 */
export const RecordBodyTableEditor: React.FC<RecordBodyTableEditorProps> = ({ objectName, relationshipField, title }) => {
  // The line grid's body loads on first use (objectstack#36102). Start it now,
  // while the child schema is fetched, so the grid is there before its columns.
  preloadGridField();
  const session = useContext(RecordEditSessionContext);
  const record = useRecordContext();
  // The record page's adapter, as its related lists read it.
  const dataSource = record?.dataSource as any;
  const parentObject = record?.objectName;
  const parentId = record?.recordId;
  const perms = usePermissions();
  const { currency: homeCurrency, organizationTimezone: homeTimeZone, organizationLocale: homeLocale } = useLocalization();
  const { t } = useFormChromeTranslation();
  const booleanLabel = useBooleanValueLabel();
  const booleanTrue = booleanLabel(true);
  const booleanFalse = booleanLabel(false);
  const id = `${objectName}.${relationshipField}`;

  const [childSchema, setChildSchema] = useState<{ fields?: Record<string, any> } | null>(null);
  const [rows, setRows] = useState<Record<string, any>[] | null>(null);
  const [original, setOriginal] = useState<Record<string, any>[]>([]);
  const [rowErrors, setRowErrors] = useState<BodyTableRowError[] | null>(null);
  const [tableErrors, setTableErrors] = useState<string[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!dataSource || typeof dataSource.getObjectSchema !== 'function') return;
    // The child schema is what draws the line grid, so it lands together with
    // the grid's body (objectstack#36102); `preloadGridField` never rejects.
    Promise.all([dataSource.getObjectSchema(objectName), preloadGridField()])
      .then(([s]) => { if (!cancelled) setChildSchema(s ?? { fields: {} }); })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [dataSource, objectName]);

  // objectstack#41414 — the table's totals column and form factor are the
  // placing group's (`fieldGroups[].amountField` / `inlineEdit`), the one
  // place they are written since spec 19.1.0 retired the FK's keys.
  const parentFieldGroups = (record?.objectSchema as { fieldGroups?: unknown } | undefined)?.fieldGroups;
  const derived = useMemo(() => {
    if (!childSchema || !parentObject) return null;
    try {
      const detail = deriveDetail(objectName, childSchema as any, parentObject, {
        booleanLabel,
        relationshipField,
        parentFieldGroups,
      });
      // objectstack#44800 — the columns and the total this reader has values for.
      const served = { objectName, objectSchema: childSchema, perms };
      const columns = servedColumns(detail.columns, served);
      const amountField = servedAmountField(detail.amountField, served);
      return {
        ...detail,
        columns,
        amountField,
        // objectstack#45096 — the total's column, worked out though the group leaves it out.
        // objectstack#46040 — and the fields an edit of another cell may empty.
        offGridColumns: servedColumns([
          ...offGridAmountColumns(columns, amountField, childSchema as any),
          ...offGridDependentColumns(columns, childSchema as any, detail.relationshipField),
        ], served),
        fieldAccess: lineFieldAccess(perms, objectName, childSchema),
      };
    } catch {
      return null;
    }
    // Keyed on the two WORDS, not on `booleanLabel` (a new function each render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childSchema, parentObject, parentFieldGroups, objectName, relationshipField, booleanTrue, booleanFalse, perms]);

  // The lines as stored, read once per edit session (the editor mounts with it).
  useEffect(() => {
    let cancelled = false;
    if (!dataSource || parentId == null || !derived) return;
    Promise.resolve(dataSource.find(objectName, {
      $filter: { [relationshipField]: parentId },
      $orderby: derived.lineOrder,
      $top: BODY_TABLE_EDIT_LIMIT,
    }))
      .then((res: any) => {
        if (cancelled) return;
        const loaded = (res?.data ?? []) as Record<string, any>[];
        setOriginal(loaded.map((r) => ({ ...r })));
        setRows(loaded.map((r) => ({ ...r })));
      })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [dataSource, parentId, derived, objectName, relationshipField]);

  // Apart from `derived`, which the read above follows: an amount withheld for a
  // field of a linked record shows only in the lines it answered (objectstack#45942).
  const amountField = useMemo(
    () => derived ? servedAmountField(derived.amountField, { objectName, objectSchema: childSchema, perms }, original) : undefined,
    [derived, objectName, childSchema, perms, original],
  );

  // objectstack#35816 — a new line starts on the child object's static
  // defaults, the values a create form seeds (`schemaDefaultValues`), so a
  // required column with a default is filled instead of flagged empty. A
  // computed default is shown by `settleRows` below; `NOW()` is not, and the
  // server fills it as it fills an omitted field. The session
  // facts are the ones `ObjectForm` threads (objectstack#35940): the acting
  // user, the organization's currency and time zone. Until the child schema
  // answers there are no defaults, and a new line starts blank.
  const newRowValues = useMemo(
    () =>
      childSchema
        ? schemaDefaultValues(childSchema, { currentUserId: perms.userId, homeCurrency, homeTimeZone, homeLocale })
        : undefined,
    [childSchema, perms.userId, homeCurrency, homeTimeZone, homeLocale],
  );

  // objectstack#36249 — the currency of each money column, as the record form
  // and the other line hosts hand it to the grid: a line amount that follows
  // this record through `relationshipField` is in this record's code
  // (`columnCurrencies`), and any other money column is in its own field's
  // currency (`columnFields`). A pick copies an amount only into a column in
  // the same currency.
  //
  // The record is read as the user has it in the open edit, not as stored:
  // the edit state saves a code change on the record and its new lines in one
  // batch, so a code staged in the inline draft is the code the lines are
  // saved under. A live value is `{ ...data, ...draft }` (InlineEditContext).
  // The line pickers' filters read that same record (objectstack#45389).
  const inline = useInlineEdit();
  const savedRow = record?.data as Record<string, unknown> | undefined;
  const draftRow = inline?.draft;
  const headerRow = useMemo<Record<string, unknown> | undefined>(
    () => (draftRow && Object.keys(draftRow).length > 0 ? { ...(savedRow ?? {}), ...draftRow } : savedRow),
    [savedRow, draftRow],
  );
  const followedCurrencies = useMemo(
    () => followedColumnCurrencies(
      parentCurrencyFieldsOf(childSchema?.fields as Record<string, unknown> | undefined, relationshipField),
      headerRow,
      homeCurrency,
    ),
    [childSchema, relationshipField, headerRow, homeCurrency],
  );
  const lineCurrencyFields = useMemo(
    () => currencyFieldDefsOf(childSchema?.fields as Record<string, unknown> | undefined),
    [childSchema],
  );

  // objectstack#44589 — a new line shows its computed defaults, and each
  // follows the cells it reads, by the rules of the record form's lines. No
  // edit of the user's, so nothing is reported dirty.
  const defaultsFacts = useCreateDefaultsFacts();
  const saving = session?.saving;
  useLayoutEffect(() => {
    if (!rows || !derived || saving) return;
    const columns = [...derived.columns, ...derived.offGridColumns];
    const settled = settleRows(rows, {
      childSchema,
      relationshipField,
      facts: defaultsFacts,
      columns,
      canCreate: fieldWriteGate(perms, objectName, 'create'),
      recompute: (row) => computeRow(columns, row, homeCurrency, lineColumnCurrencies(row, followedCurrencies, lineCurrencyFields, homeCurrency), derived.fieldAccess),
    });
    if (settled !== rows) setRows((prev) => (prev === rows ? settled : prev));
  }, [rows, derived, childSchema, relationshipField, defaultsFacts, perms, objectName, saving, homeCurrency, followedCurrencies, lineCurrencyFields]);

  // objectstack#38521 — the record's whole-record hand lock (its object's
  // `uiReadonlyWhen`, from the record context's served definition) covers
  // these lines as it covers the edit form's (objectstack#38249). The record
  // page keeps Edit live on a locked document when some field could still
  // open, so the edit state can open over locked lines. Judged as the edit
  // form judges it: over the record as the user has it in the open edit, the
  // stored row as `previous` (`parentHandLockHolds`). While it holds, no line
  // is added, duplicated, removed or reordered, and every cell whose child
  // field owns no hand lock is locked (`lockColumnsByParentHandLock`); a child
  // field's own `uiReadonlyWhen` / `uiReadonly: true` judges its cell instead.
  // Declared writes are untouched: nothing on the server reads either key.
  const predicateScope = usePredicateScope();
  const parentSchema = record?.objectSchema as { uiReadonlyWhen?: unknown; fields?: unknown } | undefined;
  const parentHandLocked = useMemo(
    () => parentHandLockHolds(parentSchema, headerRow, { previous: savedRow, scope: predicateScope, parentObjectName: parentObject }),
    [parentSchema, headerRow, savedRow, predicateScope, parentObject],
  );

  // The two writes are the child's: a new line is a child created under this
  // record, so its `create.visibleWhen` reads the record as New's does
  // (objectstack#45599), with the changes of the open edit.
  const lineAddAllowed = useMemo(() => {
    const verdict = resolveAffordance('relatedNew', { objectSchema: childSchema as SchemaLike | null, objectName, perms });
    return verdict.allowed && relatedCreateVisible(verdict.predicates, {
      record: headerRow,
      fields: parentSchema?.fields,
      scope: predicateScope,
    });
  }, [childSchema, objectName, perms, headerRow, parentSchema, predicateScope]);

  const snapshotRef = useRef<BodyTableSnapshot | null>(null);
  snapshotRef.current = rows && derived
    ? { childObject: objectName, relationshipField, rows, original, childSchema, perms }
    : null;

  const refusedAmountsRef = useRef<() => LineAmountRefusal[]>(() => []);
  refusedAmountsRef.current = () => lineAmountRefusals({
    columns: derived?.columns as GridColumn[] | undefined ?? [],
    rows: rows ?? [],
    storedRows: original,
    tenantCurrency: homeCurrency,
    columnCurrencies: followedCurrencies,
    columnFields: lineCurrencyFields,
    fieldAccess: derived?.fieldAccess,
    t,
  });

  const register = session?.register;
  useEffect(() => {
    if (!register) return;
    return register({
      id,
      snapshot: () => snapshotRef.current,
      refusedAmounts: () => refusedAmountsRef.current(),
      setErrors: (r, tbl) => {
        setRowErrors(r && r.length > 0 ? r : null);
        setTableErrors(tbl && tbl.length > 0 ? tbl : null);
      },
    });
  }, [register, id]);

  const reportDirty = session?.reportDirty;
  // objectstack#45351 — a file still uploading when the edit is cancelled
  // reaches the grid after this editor is gone: the closed edit has no change
  // to report, or the next one would open as already changed.
  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);
  const onChange = useCallback((next: Record<string, any>[]) => {
    if (!openRef.current) return;
    setRows(next);
    reportDirty?.(id, true);
  }, [reportDirty, id]);

  if (!session) return null;

  const lineSource = { objectSchema: childSchema as SchemaLike | null, objectName, perms };
  const heading = title || (childSchema as any)?.pluralLabel || (childSchema as any)?.label || objectName;
  const labelOf = (field?: string) =>
    (field && (derived?.columns.find((c) => c.name === field)?.label || (childSchema?.fields as any)?.[field]?.label)) || field;

  return (
    <section
      className="space-y-2"
      data-body-table-editor={id}
      aria-busy={rows === null && !loadFailed ? true : undefined}
    >
      <h3 className="text-sm font-medium text-foreground">{heading}</h3>
      {loadFailed ? (
        <p className="py-4 text-sm text-destructive" role="alert">
          {t('form.lineItems.loadFailed')}
        </p>
      ) : rows === null || !derived ? (
        <p className="py-4 text-sm text-muted-foreground">{t('common.loading')}</p>
      ) : (
        <LineItemsField
          value={rows}
          storedRows={original}
          linesOf={{ parentObject, childObject: objectName, relationshipField }}
          onChange={onChange}
          disabled={session.saving}
          // The header as the user has it in the open edit, not as stored: a
          // column's rules follow a header field changed in the same edit.
          contextRecord={headerRow}
          lookupAutofill={lookupAutofillByField(childSchema?.fields as Record<string, unknown> | undefined)}
          columnCurrencies={followedCurrencies}
          columnFields={lineCurrencyFields}
          // Each child field's help, on its column header (objectstack#35804).
          columnHelp={columnHelpByField(childSchema?.fields as Record<string, unknown> | undefined)}
          offGridColumns={derived.offGridColumns}
          fieldAccess={derived.fieldAccess}
          newRowValues={newRowValues}
          // objectstack#35816 — a new line's empty required cell reads red
          // once a save was refused, not the moment the line appears; the
          // server stays the judge of what is missing.
          newRowRequiredShown={rowErrors !== null || tableErrors !== null}
          field={({
            columns: underLineHeader(
              parentHandLocked ? lockColumnsByParentHandLock(derived.columns as GridColumn[]) : (derived.columns as GridColumn[]),
              headerRow && { field: relationshipField, record: headerRow },
            ),
            // The placing group's declared `amountField`, never a derived
            // column: no declaration, no totals line (ruling 7720512413).
            totalField: amountField,
            sortField: derived.sortField,
            // The record's hand lock withholds add (and Duplicate), remove and
            // reorder (objectstack#38521).
            allowAdd: !parentHandLocked && lineAddAllowed,
            allowDelete: !parentHandLocked && resolveAffordance('relatedRowDelete', lineSource).allowed,
            ...(parentHandLocked ? { allowReorder: false } : {}),
          } satisfies Partial<GridFieldMetadata>) as GridFieldMetadata}
        />
      )}
      {(rowErrors || tableErrors) && (
        <ul
          role="alert"
          className={cn('space-y-0.5 rounded-md border border-destructive/20 bg-destructive/10 px-2 py-1 text-xs text-destructive')}
        >
          {(rowErrors ?? []).map((e, i) => (
            <li key={`row-${i}`} {...{ [BODY_TABLE_ROW_ERROR_ATTR]: e.row }}>
              <span className="font-medium">
                {t('detail.bodyTableRow', { row: e.row + 1 })}
                {e.field ? ` · ${labelOf(e.field)}` : ''}
              </span>
              {': '}
              {e.message}
            </li>
          ))}
          {(tableErrors ?? []).map((message, i) => (
            <li key={`table-${i}`} {...{ [BODY_TABLE_ERROR_ATTR]: '' }}>{message}</li>
          ))}
        </ul>
      )}
    </section>
  );
};
