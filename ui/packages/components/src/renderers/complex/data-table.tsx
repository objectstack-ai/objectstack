/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

// Enterprise-level DataTable Component (Airtable-like)
import React, { startTransition, useContext, useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import { cn } from '../../lib/utils';
import { resolveIcon } from '../action/resolve-icon';
import { hasDeclaredVisibilityGate } from '../action/visibility-gate';
import { DisabledReasonMenuLabel, menuItemReasonAria, useDisabledReason } from '../action/disabled-reason';
import { useGridFieldAuthoring } from '../../context/gridFieldAuthoring';
import { useGridCellSelection } from '../../context/gridCellSelection';
import { editsAtRest, keepUnderWay, underWayEdits, useKeptEditsOfGoneRecords, withoutEdit, withoutKeys } from './keptCellEdits';
import { useGridColumnDescription, useGridHeaderMenu } from '../../context/gridHeaderMenu';
import { useGridLongText } from '../../context/gridLongText';
import { LONG_TEXT_CELL_CLASS, clampsLongText, longTextColumnStyles } from './longTextColumnWidth';
import { caretToEnd, cellOpenerAt, defaultTyping, defaultValueFromText, firstCellOpener, firstEditorControl, firstRecordChip, isCellWidgetTarget, isCommandLetter, isImeKey, isPrintableKey, recordChipAt } from './dataTableCellSelection';
import { useHorizontalOverflow, HOVER_SCROLLBAR_CLASSES } from '../../custom/use-horizontal-overflow';
import { isRightToLeft, startEdgeX } from './dataTableDirection';
import { rowSurfaceText } from './dataTableRowText';
import { ActiveListRow, listRecordIdOf } from '../../custom/record-list-face';
import { describeIgnoredBind, describeNonArrayData, describeUnsavableEditable } from './dataTableBindDiagnostic';
import { CellOverlay } from './dataTableCellOverlay';
import type { ClipboardCell, ClipboardTable } from './dataTableCellClipboard';
import { CellRangeLayer, CellRangeMark, pastedTable, readTable, useTableRange, type RangeTable } from './dataTableRange';
import { readClipboardCell } from './dataTableRangeWrite';
import { CELL_OVERLAY_HOST_CLASS, isCellContentTruncated, type CellOverlaySize } from './dataTableCellOverlayDom';
import { RowsInSteps } from './rowsInSteps';
import { ComponentRegistry, compareByOptionOrder, compareSortValues, csvBlob, evalRowPredicate, formatDate, hasDeclaredPredicate, isActionSwitchedOff, formatDateTime, fromDateTimeInputValue, getSortValue, isEmptyValue, isImpossibleStoredDay, optionRanksOf, toDateInputValue, toDateTimeInputValue } from '@object-ui/core';
import type { DataTableSchema, TableColumn, TableSortItem, TableColumnType } from '@object-ui/types';
import type { SortDirection } from '@objectstack/spec/shared';
import { SchemaRenderer, toRenderableSchema, useCapabilityGate, useRowPredicate, usePredicateScope, extractFieldErrors, notExecutedSaveMessage, unmarkedRefusalLines, OpenRowEditsContext, useReportRecordChanges } from '@object-ui/react';
import { createSafeTranslation, useDisplayLocale } from '@object-ui/i18n';
import { 
  Table, 
  TableHeader, 
  TableBody, 
  TableHead, 
  TableRow, 
  TableCell, 
  TableCaption 
} from '../../ui/table';
import { Button } from '../../ui/button';
import { Popover, PopoverContent } from '../../ui/popover';
import { Anchor as PopoverAnchor } from '@radix-ui/react-popover';
import { Input } from '../../ui/input';
import { Checkbox } from '../../ui/checkbox';
import { TriStateCheckbox } from '../../custom/tri-state-checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select';
import { 
  ChevronUp, 
  ChevronDown, 
  ChevronsUpDown,
  ListFilter,
  Search,
  Download,
  Edit,
  Pencil,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  GripVertical,
  X,
  Plus,
  MoreHorizontal,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Loader2,
  SquareArrowOutUpRight,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu';

/**
 * The inline date editors read and write through `@object-ui/core`'s native
 * date adapters (`toDateInputValue` / `toDateTimeInputValue` /
 * `fromDateTimeInputValue`), the one set `@object-ui/fields`' date widgets
 * use. The table used to keep private copies of them, with no check for a
 * stored day that does not exist: a `datetime` value written on 30 February
 * showed as March 2nd and a minutes-only edit wrote that day back, and a
 * `date` value on it blanked silently (objectui#10625). A `date` field stays a
 * plain `yyyy-MM-dd` string; a `datetime` field round-trips through ISO.
 */
// Column types that should edit as a numeric `<Input type="number">`.
//
// `int` / `integer` / `float` / `double` USED to be members (`fc62bb490`).
// They were never declared by `TableColumn.type` — they arrived because
// column-inference producers forwarded an object schema's field type verbatim,
// which is also why this key had to be read through an `as any` below. Those
// producers now fold their inferred value onto the declared vocabulary at their
// emit seam (`normalizeTableColumnType`), so an undeclared spelling can no
// longer reach this set. Typed as `TableColumnType` so re-adding one is a tsc
// error rather than a silent re-opening of the undeclared dialect.
/**
 * objectstack#35688 — how wide a built-in editor's layer starts (a host's
 * injected editor sizes its own). Never narrower than the cell.
 */
function builtInEditorWidthClass(type: TableColumnType | undefined): string | undefined {
  // A typed value (text, numbers) starts as wide as its cell (objectstack#36023).
  return type === 'date' || type === 'datetime' ? 'min-w-56' : undefined;
}

/**
 * The built-in typed editor at the cell's own size (objectstack#36023): one row
 * tall inside the layer's 2px frame, square, with no border, fill or ring of
 * its own. `data-in-cell-face="input"` on its box flattens the layer.
 */
const BUILT_IN_FLAT_INPUT_CLASS =
  'h-[calc(var(--radix-popper-anchor-height,2rem)-4px)] rounded-none border-0 bg-transparent px-2.5 py-0 text-sm shadow-none focus-visible:ring-0 focus-visible:ring-offset-0';

const NUMERIC_EDIT_TYPES = new Set<TableColumnType>(['number', 'currency', 'percent']);

/**
 * The identity a pending edit is kept under (objectui#12310): the record's id
 * (`row.id`, the id `getRowId` reads; a null one names no record), or, for a
 * row that carries none, the row object itself. Never a position. A pending edit used to be keyed by its
 * row's page-local index, so any re-read that put the page in a new order (a
 * row save's refresh, the data-invalidation bus, a page change) drew a kept
 * edit on whichever record now sat at that index, and Save All wrote it
 * there.
 *
 * An id-less row has no identity that survives a re-read, so its edit follows
 * the row OBJECT: it stays put through a client-side sort, filter or page
 * change, and a re-read that hands over new objects leaves it pending against
 * the object it was typed on, never against the row now in its place.
 */
type PendingRowKey = unknown;

function pendingRowKeyOf(row: unknown): PendingRowKey {
  if (row !== null && typeof row === 'object' && 'id' in row && row.id != null) return row.id;
  return row;
}

/**
 * One row's staged edits, per column key, and the row they were last staged
 * against. The row is read only when the rows the table holds no longer
 * include that record (a re-read dropped it, or it sits on another server
 * page): the row's next save then hands the edit over with the row it was
 * typed on, never with the row at its old position.
 *
 * `startedOn` is the row as it was when the oldest of these edits began
 * (objectstack#44385). A row read again meanwhile may hold someone else's
 * change, which the reader did not see when the edit began.
 */
interface PendingRow {
  row: any;
  startedOn: any;
  changes: Record<string, any>;
}
type PendingChanges = Map<PendingRowKey, PendingRow>;

/** What a cell held before the edit now on it: its staged value, if any, and that value's refusal. */
interface KeptEdit {
  had: boolean;
  value: any;
  error?: string;
}

/**
 * A committed value the host still asks about (objectstack#44659). It stays
 * staged and drawn as being saved, and is sent once the answer is yes; `kept`
 * is what a no puts back, or `replaced`, the unanswered commit it took the
 * place of, which is then asked about again. `row` is the record as the table
 * held it then; `ownSave`: the table's own save of the cell, or of the row,
 * has landed since, so a stored value that moves with it is not the host's.
 */
interface AskedCommit {
  rowKey: PendingRowKey;
  columnKey: string;
  value: unknown;
  row: any;
  startedOn: any;
  kept: KeptEdit;
  replaced?: AskedCommit;
  ownSave?: 'cell' | 'row';
  declined?: boolean;
}

/** The cell an inline editor is open on, and the row it was opened on. */
interface EditingCell {
  rowKey: PendingRowKey;
  columnKey: string;
  row: any;
}

/** A decimal numeral, as a number `<input>` hands it back — never hex, `Infinity` or blank. */
const DECIMAL_NUMERAL = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;

/** A number and the decimal string that spells it (`5` and `'5.0'`) are one value. */
function isSameCellScalar(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'string') {
    const s = b.trim();
    return DECIMAL_NUMERAL.test(s) && Number(s) === a;
  }
  if (typeof b === 'number' && typeof a === 'string') return isSameCellScalar(b, a);
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}

/**
 * Whether a value an inline editor hands back is the value the row LOADED with
 * (objectui#11816) — the one question that decides whether a cell is staged as
 * an edit. Before this, every commit was staged, so clicking into a cell and
 * out again showed "1 row modified · Save All (1)" for a row nobody changed.
 *
 * Each rule answers a round trip the editors measurably make:
 *
 * - **The emptiness floor** (`isEmptyValue`, `@object-ui/core`): `null`,
 *   `undefined`, `''` and `[]` are one blank here. `startEdit` seeds the
 *   editor with `''` for a cell that loaded `null`, so a text cell left as it
 *   was hands back `''`, and an emptied multi-select hands back `[]`.
 * - **A number against its decimal string**: the built-in number editor stores
 *   the `<input>`'s string, so retyping `5` over a loaded `5` hands back `'5'`.
 * - **A multi-value set in another order**: toggling an option off and on
 *   again appends it, so `['a', 'b']` comes back as `['b', 'a']`.
 * - **Two objects that serialize alike** are the same value.
 *
 * ⚠️ The failure direction is asymmetric, as `isSameStoredValue` in
 * `@object-ui/plugin-form` says of its own rule: "unchanged" about a changed
 * pair drops the user's edit, "changed" about an equal pair costs one redundant
 * write. So nothing else is equal — in particular a select's stored code is
 * never compared with an option LABEL: the option widgets hand back
 * `option.value`, the code the row stores.
 */
function isUnchangedCellValue(staged: unknown, loaded: unknown): boolean {
  if (isEmptyValue(staged) && isEmptyValue(loaded)) return true;
  if (Array.isArray(staged) && Array.isArray(loaded)) {
    if (staged.length !== loaded.length) return false;
    const unmatched = [...loaded];
    return staged.every((item) => {
      const at = unmatched.findIndex((other) => isSameCellScalar(item, other));
      if (at < 0) return false;
      unmatched.splice(at, 1);
      return true;
    });
  }
  return isSameCellScalar(staged, loaded);
}

/**
 * `prev` with one cell's edit staged — or, when `value` is the loaded value,
 * with that cell's entry REMOVED, and the row's with it once nothing else is
 * staged on it (objectui#11816). That is what makes staging a value back to
 * the loaded one un-mark the row. Returns `prev` itself when nothing changes,
 * so a no-op commit schedules no state update.
 *
 * The edit is kept under the record's key, with `row` (the row it is staged
 * against, whose own value for the column is the loaded one) as its snapshot
 * (objectui#12310).
 *
 * `inFlight` is what a running save sent for this record (objectui#12322).
 * While a save of the cell is in flight, the record will hold the value sent,
 * or the loaded one if the save fails, so no commit there is called
 * unchanged: it is staged, and the save's settle (`removeSentEdits`) decides
 * what stays. Otherwise a cell re-edited back to its loaded value during its
 * save would be dropped here, and the save would then write the old edit.
 */
function stageCellChange(
  prev: PendingChanges,
  rowKey: PendingRowKey,
  row: any,
  columnKey: string,
  value: unknown,
  startedOn: any,
  inFlight?: Record<string, unknown>,
): PendingChanges {
  const current = prev.get(rowKey);
  const unchanged = !(inFlight && columnKey in inFlight) && isUnchangedCellValue(value, row?.[columnKey]);
  if (unchanged && !(current && columnKey in current.changes)) return prev;
  const next = new Map(prev);
  const rowChanges = { ...(current?.changes || {}) };
  if (unchanged) delete rowChanges[columnKey];
  else rowChanges[columnKey] = value;
  if (Object.keys(rowChanges).length > 0) next.set(rowKey, { row, startedOn: current?.startedOn ?? startedOn, changes: rowChanges });
  else next.delete(rowKey);
  return next;
}

/**
 * Whether a value committed in a cell is one of its own. The value a running
 * save sends is not, by the same reading as `removeSentEdits`: it stands or
 * goes with that save.
 */
function changesCell(row: any, columnKey: string, value: unknown, inFlight: Record<string, unknown> | undefined): boolean {
  return inFlight && columnKey in inFlight ? !Object.is(value, inFlight[columnKey]) : !isUnchangedCellValue(value, row?.[columnKey]);
}

/**
 * The pending edits once a save of `sent` (record key -> the changes it
 * handed over) has landed (objectui#12322). For each record sent, each column
 * whose staged value is still the very value sent is removed, and the
 * record's entry goes once nothing else is staged on it. Everything else
 * stays: an edit staged on another record during the save, another column
 * staged on the record being saved, a new value for a column being saved.
 *
 * It is applied as a `setPendingChanges` updater, to the edits as they stand
 * when the save settles. Applied to the copy read when the save was pressed,
 * it would drop every edit made during the round trip, with no signal.
 *
 * "Still the value sent" means the same value (`Object.is`), not
 * `isUnchangedCellValue`'s equality. The question here is whether the cell was
 * staged again since it was sent. A value staged again with an equal copy (a
 * lookup picked again) stays pending, which costs at most one redundant
 * write. An equality judged too loosely would drop an edit instead.
 *
 * Returns `prev` itself when nothing is removed.
 */
function removeSentEdits(
  prev: PendingChanges,
  sent: ReadonlyMap<PendingRowKey, Record<string, unknown>>,
): PendingChanges {
  let next: PendingChanges | null = null;
  for (const [rowKey, sentChanges] of sent) {
    const current = prev.get(rowKey);
    if (!current) continue;
    const remaining = { ...current.changes };
    let removed = false;
    for (const columnKey of Object.keys(sentChanges)) {
      if (columnKey in remaining && Object.is(remaining[columnKey], sentChanges[columnKey])) {
        delete remaining[columnKey];
        removed = true;
      }
    }
    if (!removed) continue;
    next ??= new Map(prev);
    if (Object.keys(remaining).length > 0) next.set(rowKey, { ...current, changes: remaining });
    else next.delete(rowKey);
  }
  return next ?? prev;
}

/**
 * Human label for an object/array cell value (e.g. an expanded reference like
 * `{ id, name: 'Dev Admin' }`) shown in the read-only inline editor so we never
 * render "[object Object]". Mirrors @object-ui/fields' `coerceToSafeValue`
 * (which @object-ui/components can't import — it would be a circular dep).
 */
function safeObjectLabel(value: unknown): string {
  if (value == null) return '';
  if (Array.isArray(value)) {
    return value
      .map((v) =>
        v != null && typeof v === 'object'
          ? safeObjectLabel(v)
          : String(v),
      )
      .filter(Boolean)
      .join(', ');
  }
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return String(o.name ?? o.label ?? o.externalId ?? o.id ?? o._id ?? '');
  }
  return String(value);
}

// Default English fallback translations for the data table
const TABLE_DEFAULT_TRANSLATIONS: Record<string, string> = {
  'common.loading': 'Loading…',
  'table.rowsPerPage': 'Rows per page',
  'table.pageInfo': 'Page {{current}} of {{total}}',
  // objectui#12124 — the pager's four icon buttons' accessible names.
  'table.firstPage': 'First page',
  'table.previousPage': 'Previous page',
  'table.nextPage': 'Next page',
  'table.lastPage': 'Last page',
  'table.totalRecords': '{{count}} total',
  'table.noResults': 'No results found',
  'table.noResultsHint': 'Try adjusting your filters or search query.',
  'table.sortAsc': 'Sort ascending',
  'table.sortDesc': 'Sort descending',
  'table.filterByColumn': 'Filter by this column',
  'table.hideColumn': 'Hide column',
  'table.moveColumnLeft': 'Move left',
  'table.moveColumnRight': 'Move right',
  'table.exportCSV': 'Export CSV',
  'table.addRecord': 'Add record',
  'table.open': 'Open',
  'table.search': 'Search…',
  'table.saveFailed': 'Save failed',
  'table.selected': '{{count}} selected',
  // objectui#11690 — the selection checkboxes' accessible names.
  'table.selectAllRows': 'Select all rows',
  'table.selectRow': 'Select row',
  // objectui#12145 — the row menu trigger's accessible name.
  'table.rowActions': 'Row actions',
  'table.edit': 'Edit',
  'table.delete': 'Delete',
  // #25916 — the hover open affordance.
  'table.openRecord': 'Open record',
  // objectstack#35684 — a selected cell that opens no editor, when its host
  // gives no reason of its own.
  'table.cellReadOnly': 'This cell can\'t be edited here.',
  // objectstack#36023 — why a list cell's typed value was not saved, said under the editor.
  'table.cellNotNumber': 'Enter a number.',
  'table.cellInvalid': 'This value isn\'t valid.',
  // objectstack#36289 — why a cell menu's Paste left the cell as it was.
  'table.pasteNotValue': 'The copied text can\'t go in this cell.',
  'table.cellHasNoEmpty': 'This cell is either on or off, so it can\'t be left empty.',
  'table.rangeSelected': 'Selected {{rows}} rows by {{columns}} columns',
  'table.pasteUnavailable': 'The browser didn\'t let the list read the clipboard. Select the cell and press Ctrl+V (⌘V) to paste.',
  'validation.email': 'Please enter a valid email address',
  'validation.url': 'Please enter a valid URL',
  // objectstack#35685 — a list cell's own save state, and the way out of a
  // rule the list cannot complete.
  'table.cellSaving': 'Saving…',
  'table.cellSaved': 'Saved',
  // objectstack#35689 — what the table's live region says when cells saved.
  'table.cellSavedAnnouncement': 'Saved: {{fields}}',
  // The pack's list punctuation the announcement joins column names with
  // (`、` in ja and zh), the key the form's field lists use.
  'validation.formInvalidJoiner': ', ',
  'table.openRecordToFinish': 'Open the record to finish this change',
  'common.actions': 'Actions',
  // objectui#10625 — the inline date editors' notice for a stored value
  // written on a day that does not exist. The SAME keys `DateField` /
  // `DateTimeField` use, with the `en` pack's values, for provider-less
  // rendering.
  'fields.date.impossibleDay':
    'The stored value "{{value}}" is not a real date. Pick a date to replace it.',
  'fields.dateTime.impossibleDay':
    'The stored value "{{value}}" is not a real date. Pick a date and time to replace it.',
};

/**
 * Safe wrapper for useObjectTranslation that falls back to English defaults
 * when I18nProvider is not available (e.g., standalone usage).
 *
 * Delegates to `@object-ui/i18n`'s `createSafeTranslation`; the local copy
 * this replaced wrapped the hook in try/catch (rules-of-hooks, objectui#2879).
 * Only the COPY comes from here: the date cells below format with
 * `useDisplayLocale()`, never with the `language` this hook also reports
 * (objectui#10442).
 */
const useTableTranslation = createSafeTranslation(TABLE_DEFAULT_TRANSLATIONS, 'table.rowsPerPage');

/**
 * Pull the most useful human-readable message out of whatever the save path
 * threw. The ObjectStack adapter decorates thrown errors with the parsed
 * response body on `details` (e.g. a `{ message, error }` from a validation
 * failure), so prefer that; fall back to `error.message`, then a raw string.
 * Never returns empty — callers render it as the save-failure reason.
 */
function extractSaveErrorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown; details?: { message?: unknown; error?: unknown } };
    const detail = e.details && (e.details.message ?? e.details.error);
    if (typeof detail === 'string' && detail.trim()) return detail.trim();
    if (typeof e.message === 'string' && e.message.trim()) return e.message.trim();
  }
  return typeof error === 'string' && error.trim() ? error.trim() : 'Unknown error';
}

/**
 * The lines a refused save shows in the save bar: one per reason the refusals
 * list (a `VALIDATION_FAILED` answer keeps one `fields[]` entry per failed
 * rule), else each refusal's one message — distinct, in the order the rows
 * were sent. Said whole, never cut to one line (objectstack-ai/objectstack#27520).
 */
function saveRefusalLines(errors: readonly unknown[]): string[] {
  const lines: string[] = [];
  for (const error of errors) {
    const listed = unmarkedRefusalLines(error, () => false);
    for (const line of listed && listed.length > 0 ? listed : [extractSaveErrorMessage(error)]) {
      if (!lines.includes(line)) lines.push(line);
    }
  }
  return lines;
}

/**
 * The cells a refused row save names, field → reason, read from the refusal's
 * own field entries (`extractFieldErrors`); `null` when it names none. A field
 * the table draws no column for simply marks nothing: its reason is still in
 * the save bar.
 */
function refusedCellsOf(error: unknown): Record<string, string> | null {
  const entries = extractFieldErrors(error);
  if (!entries) return null;
  const cells: Record<string, string> = {};
  for (const { field, message } of entries) {
    if (!(field in cells)) cells[field] = message || extractSaveErrorMessage(error);
  }
  return cells;
}

/**
 * The element type of `DataTableSchema.rowActionDefs`. Derived via indexed
 * access rather than imported by name: `@object-ui/types` defines
 * `DataTableRowAction` but doesn't re-export it from its public entry, so it's
 * only reachable structurally through `DataTableSchema`.
 */
type RowActionDef = NonNullable<DataTableSchema['rowActionDefs']>[number];
/** The element type of `DataTableSchema.rowGroups` (objectui#12620). */
type RowGroup = NonNullable<DataTableSchema['rowGroups']>[number];

/**
 * The authoring shape of the built-in row Edit/Delete predicates — derived from
 * `DataTableSchema`, never restated by hand (objectui#4354). Everything below
 * reads what the production caller hands it (`schema.rowEditPredicates` /
 * `rowDeletePredicates`), so a hand-written `{ visibleWhen?: unknown; … }` here
 * would be a second definition of one authoring shape, free to drift from the
 * type it is supposed to mirror without a single test going red.
 *
 * The union of the two twins is deliberate: every consumer below serves BOTH
 * built-ins (`name: 'edit' | 'delete'`), so it may only read keys that BOTH
 * schema keys declare — if either twin dropped one, the read stops compiling
 * instead of silently reading `undefined`.
 */
type BuiltinRowPredicates = NonNullable<
  DataTableSchema['rowEditPredicates'] | DataTableSchema['rowDeletePredicates']
>;

/**
 * Evaluate a row-action visibility predicate the way the row menu's items do —
 * on the canonical CEL engine, failing CLOSED with a diagnosable warning — but
 * WITHOUT a hook.
 *
 * Hook-free matters because the row-level guard below asks this question for a
 * VARIABLE number of custom actions inside a single `useMemo`; one
 * `useRowPredicate` per action would tie the hook count to
 * `schema.rowActionDefs.length`. Mirrors
 * `useRowPredicate(pred, row, { fallback: false, warnOnError: true, label })`,
 * boolean short-circuit included — a boolean handed to the engine faults
 * ("AST-only evaluation not yet supported") and fails closed, which is how
 * `visible: true` once hid a bulk button from everyone (objectui#3492; the same
 * short-circuit is spelled out in plugin-grid's `bulkEligibility`).
 */
function evalRowActionVisibility(
  pred: unknown,
  row: any,
  scope: Record<string, unknown>,
  label: string,
  fields?: unknown,
): boolean {
  if (typeof pred === 'boolean') return pred;
  // Not dead, and not the place that decides "was a gate declared?" — the two
  // callers below answer that first, each by its own rule. `''` still arrives
  // here from `isBuiltinRowActionVisible`, whose gate is `!= null` alone; a
  // nothing-to-evaluate predicate that reached an evaluator fails CLOSED like
  // any other unevaluable one.
  if (pred == null || pred === '') return false;
  return evalRowPredicate(pred as never, row ?? {}, {
    fallback: false,
    scope,
    warnOnError: true,
    label,
    // Only plugin-grid's row menu passes the object's fields (see
    // `isCustomRowActionVisible`). This file's own callers pass none, and
    // `undefined` keeps the row payload verbatim, as before.
    fields: fields as never,
  });
}

/**
 * Does the built-in Edit/Delete item render for THIS row? The single
 * definition, read both by the item itself and by the row-level guard that
 * decides whether the "⋮" trigger exists at all. The two disagreeing is
 * objectui#3562: the guard counted handlers, the items were then filtered by
 * these predicates, and a row with every item suppressed still got a trigger
 * that opened an empty 128×10 box.
 *
 * `visibleWhen` counts as a declared gate by `!= null`, not by truthiness —
 * `visibleWhen: false` hides the item rather than reading as "ungated".
 *
 * The parameter is consumption-shaped — visibility is all this decides, so
 * `disabledWhen` is deliberately absent — but `Pick`ed from the authoring type
 * rather than hand-written, so it is a SUBSET of that type by construction
 * (objectui#4354).
 */
export function isBuiltinRowActionVisible(
  predicates: Pick<BuiltinRowPredicates, 'visibleWhen'> | undefined,
  name: 'edit' | 'delete',
  row: any,
  scope: Record<string, unknown>,
): boolean {
  const pred = predicates?.visibleWhen;
  if (pred == null) return true;
  return evalRowActionVisibility(pred, row, scope, `builtin:${name}:visibleWhen`);
}

/**
 * Does this schema-driven custom row action render for THIS row? Same
 * single-definition rule as the built-ins above, and the ONE definition for
 * every row menu: this file's (the related list's data table) and
 * plugin-grid's `RowActionMenu` (its "⋮" items, its inline primary buttons and
 * its "⋮" guard), which imports it from the `@object-ui/components` barrel
 * rather than keeping a twin (objectui#11294).
 *
 * Whether a gate is DECLARED at all is asked with `hasDeclaredVisibilityGate`,
 * the action family's one definition (objectui#3812): the related list's
 * toolbar, `action:*`, `DeclaredActionsBar` and the rest ask it too, so an
 * action cannot show in a list's header and be missing from its rows.
 *
 * - `visible: false` is a declared gate that excludes every row. Truthiness
 *   cannot answer the question: testing `!action.visible` read it as ungated
 *   and rendered the item for everyone (objectui#3758). The boolean then
 *   decides in {@link evalRowActionVisibility}, which short-circuits it instead
 *   of handing it to the engine.
 * - A blank predicate is no gate, so the action shows: `''`, a whitespace-only
 *   string, and an envelope whose `source` is blank. The blank is still
 *   reported (ADR-0137 D4) through the family's one `[blank]` report, once per
 *   blank spelling rather than once per row. This test used to be
 *   `pred == null || pred === ''`, so a whitespace-only `visible` counted as
 *   declared, was evaluated, and failed closed: the action showed in a related
 *   list's toolbar and was missing from its rows (objectui#11294).
 * - A value that is not a predicate at all (`0`, `{}`, an array, an
 *   `ast`-only envelope) IS a declared gate, one that cannot be evaluated
 *   (objectui#11358): the family's definition answers "declared", the row fold
 *   faults on it and fails closed, so the action is hidden and the fault is
 *   reported — as on every other member of the family.
 *
 * `fields` is the object's field definitions, for a caller that has them:
 * plugin-grid passes them so a relation compares as its stored foreign key
 * (see `evalRowPredicate`). This file's own callers pass none.
 */
export function isCustomRowActionVisible(
  action: { name?: string; visible?: unknown } | undefined,
  row: any,
  scope: Record<string, unknown>,
  fields?: unknown,
): boolean {
  const pred = action?.visible;
  if (!hasDeclaredVisibilityGate(pred)) return true;
  return evalRowActionVisibility(pred, row, scope, action?.name ?? 'row-action', fields);
}

/** What the row overflow menu will actually render for ONE row. */
export interface DataTableRowMenuPlan {
  /** The Open item renders: the host handed `onRowOpen` (objectstack#46178). */
  open: boolean;
  /** The built-in Edit item renders for this row. */
  edit: boolean;
  /** The built-in Delete item renders for this row. */
  remove: boolean;
  /** Custom actions surviving their own `visible` predicate, in declared order. */
  custom: RowActionDef[];
  /** Items that will render. `0` means: render no trigger at all (#3562). */
  count: number;
}

/**
 * Resolve the row overflow menu for ONE row — which items survive their
 * per-record predicates, and how many that leaves.
 *
 * Per ROW, not per table: `visibleWhen` / `visible` are per-record predicates,
 * so two rows of the same table legitimately differ (one keeps Edit, the next
 * has nothing left). A table-level guard cannot express that, which is why the
 * trigger decision lives here and is recomputed for every row.
 *
 * Only visibility is decided here — a `disabled` item still renders (greyed
 * out) and still counts, exactly as before. That counting is pinned where it
 * can be OBSERVED, on the rendered menu, by
 * `data-table-row-menu-empty-guard.test.tsx`'s "keeps the trigger for a row
 * whose only item renders merely DISABLED".
 *
 * The predicate parameters are consumption-shaped — this function reads
 * `visibleWhen` and nothing else, and the signature keeps saying so — but each
 * is `Pick`ed from the authoring key its production caller passes, rather than
 * hand-restated (objectui#4354). Same subset, minus the drift: a rename in
 * `@object-ui/types` fails here at compile time instead of leaving a stale
 * hand-copy that still type-checks against nothing.
 */
export function planDataTableRowMenu(input: {
  onRowOpen?: unknown;
  onRowEdit?: unknown;
  onRowDelete?: unknown;
  editPredicates?: Pick<NonNullable<DataTableSchema['rowEditPredicates']>, 'visibleWhen'>;
  deletePredicates?: Pick<NonNullable<DataTableSchema['rowDeletePredicates']>, 'visibleWhen'>;
  customActions: readonly RowActionDef[];
  row: any;
  scope: Record<string, unknown>;
}): DataTableRowMenuPlan {
  const { row, scope } = input;
  const open = !!input.onRowOpen;
  const edit = !!input.onRowEdit && isBuiltinRowActionVisible(input.editPredicates, 'edit', row, scope);
  const remove = !!input.onRowDelete && isBuiltinRowActionVisible(input.deletePredicates, 'delete', row, scope);
  const custom = input.customActions.filter((action) => isCustomRowActionVisible(action, row, scope));
  return {
    open,
    edit,
    remove,
    custom,
    count: (open ? 1 : 0) + (edit ? 1 : 0) + (remove ? 1 : 0) + custom.length,
  };
}

/**
 * One schema-driven custom row action in the data-table's inline row overflow
 * menu. Extracted into its own component so the action's `visible` (and
 * `disabled`) CEL predicate can be evaluated with a hook (`useCondition`)
 * without violating the rules-of-hooks inside a `.map()`.
 *
 * Mirrors `RowActionMenuItem` on the ObjectGrid path so BOTH row-menu
 * renderers honor `visible`/`disabled` identically. Previously this path
 * (used by a detail page's related list) rendered every custom action
 * unconditionally, so e.g. a member row's "Transfer Ownership"
 * (`visible: "record.role != 'owner' && …"`) showed on the owner's own row.
 *
 * Bare field references (`role`) resolve against the row record and `record.`
 * references (`record.role`) against the same, while `features`/`user` come
 * from the ambient ExpressionProvider scope — so gating stays consistent with
 * the grid's own row menu.
 *
 * Exported for unit tests — NOT part of the package's public API: the
 * `@object-ui/components` barrel only side-effect-imports this module (to run
 * its `ComponentRegistry.register`), so this named export is reachable solely
 * via the deep module path the colocated test uses.
 */
export const DataTableRowActionItem: React.FC<{
  action: RowActionDef;
  row: any;
  onActionDef?: (action: RowActionDef, row: any) => void | Promise<void>;
}> = ({ action, row, onActionDef }) => {
  // Evaluate on the canonical CEL engine (issue #1584): row bound as
  // `record.*`, ambient `features`/`current_user` scope merged. Both keys fail
  // CLOSED, each in its own direction: a `visible` that faults hides the item,
  // a `disabled` that faults DISABLES it, and both warn.
  //
  // `disabled` used to fail soft (not disabled), so `disabled:
  // !current_user.can(…)` left the item pressable until the permissions
  // payload arrived (objectui#11242 — Rider 1 of objectui#4421). Same
  // mechanism as `page:header` (objectui#11212) and plugin-grid's
  // `RowActionMenuItem`: the key's fail direction is the evaluator's
  // `fallback`, per key rather than a `can()` special case, and since that
  // fallback also answers an ABSENT predicate the verdict only counts where a
  // gate is DECLARED. The built-in `disabledWhen` below stays fail-soft.
  //
  // `visible` goes through the shared `isCustomRowActionVisible` — the SAME
  // function the row-level guard uses to decide whether this row gets a "⋮"
  // trigger at all, so an item can never be suppressed behind a trigger that
  // survived (objectui#3562).
  const scope = usePredicateScope();
  const isVisible = useMemo(() => isCustomRowActionVisible(action, row, scope), [action, row, scope]);
  const disabledVerdict = useRowPredicate(action.disabled, row, { fallback: true, warnOnError: true, label: `${action.name}:disabled` });
  const isDisabled = hasDeclaredPredicate(action.disabled) && disabledVerdict;
  // The reason the record header gives for the same verdict: the declared
  // `disabledReason`, else the generic sentence, as the item's second line and
  // its accessible description. Only the declared `disabled` earns it.
  const disabledReason = useDisabledReason(isDisabled, action.disabledReason);
  if (!isVisible) return null;
  const ActionIcon = resolveIcon(action.icon);
  return (
    <DropdownMenuItem
      disabled={isDisabled}
      onClick={() => { if (!isDisabled) void onActionDef?.(action, row); }}
      data-testid={`row-action-${action.name}`}
      {...menuItemReasonAria(disabledReason)}
      className={cn(
        action.variant === 'danger' && 'text-destructive focus:text-destructive',
      )}
    >
      {/* Dynamic icon resolution from Lucide, not component creation during render */}
      {/* eslint-disable-next-line react-hooks/static-components */}
      {ActionIcon && <ActionIcon className="me-2 h-4 w-4" />}
      {/* An item with no reason keeps its bare label, as before. */}
      {disabledReason
        ? <DisabledReasonMenuLabel reason={disabledReason}>{action.label || action.name}</DisabledReasonMenuLabel>
        : action.label || action.name}
    </DropdownMenuItem>
  );
};

/**
 * A built-in Edit/Delete item in the data-table's row overflow menu, gated by
 * the per-record CEL predicates from the object's `userActions.edit` /
 * `delete` object form (objectui#2614) — `schema.rowEditPredicates` /
 * `rowDeletePredicates`. Mirrors `BuiltinRowActionItem` on the ObjectGrid
 * path so BOTH row-menu renderers honor the predicates identically (the
 * related-list case is where the master-detail scenario from the issue
 * actually renders). Same posture: `visibleWhen` fails CLOSED, `disabledWhen`
 * fails soft. Evaluation only happens when the menu is open (Radix mounts
 * content lazily), so declared predicates cost nothing at table render time.
 *
 * Exported for unit tests — NOT part of the package's public API (the barrel
 * only side-effect-imports this module; see `DataTableRowActionItem`).
 */
export const DataTableBuiltinRowActionItem: React.FC<{
  name: 'edit' | 'delete';
  /**
   * The whole authoring pair, because this component reads both keys — derived
   * from `DataTableSchema` rather than hand-copied (objectui#4354).
   */
  predicates?: BuiltinRowPredicates;
  row: any;
  icon: React.ReactNode;
  label: string;
  className?: string;
  onSelect: (row: any) => void;
}> = ({ name, predicates, row, icon, label, className, onSelect }) => {
  // `visibleWhen` is read through the shared `isBuiltinRowActionVisible`, the
  // same function the row-level guard counts with — see objectui#3562.
  const scope = usePredicateScope();
  const isVisible = useMemo(
    () => isBuiltinRowActionVisible(predicates, name, row, scope),
    [predicates, name, row, scope],
  );
  const isDisabled = useRowPredicate(predicates?.disabledWhen, row, {
    fallback: false,
    warnOnError: true,
    label: `builtin:${name}:disabledWhen`,
  });
  const disabled = predicates?.disabledWhen != null && isDisabled;
  // The reason the record page gives for the same verdict (objectstack#35135,
  // objectstack#35293): `userActions` declares no reason key, so the declared
  // `disabledWhen` holding earns the generic `actions.notAvailableForRecord`
  // sentence, as the item's second line and its accessible description — the
  // shape `DataTableRowActionItem` above gives a custom action. Called ahead of
  // the early return, with the other hooks.
  const disabledReason = useDisabledReason(disabled);
  if (!isVisible) return null;
  return (
    <DropdownMenuItem
      disabled={disabled}
      onClick={() => { if (!disabled) onSelect(row); }}
      data-testid={`row-action-builtin-${name}`}
      {...menuItemReasonAria(disabledReason)}
      className={className}
    >
      {icon}
      {/* An item with no reason keeps its bare label, as before. */}
      {disabledReason
        ? <DisabledReasonMenuLabel reason={disabledReason}>{label}</DisabledReasonMenuLabel>
        : label}
    </DropdownMenuItem>
  );
};

/**
 * The row "⋮" menu's custom actions: `rowActionDefs`, capability-gated and
 * switch-off-filtered, and only when there is a handler to dispatch them to.
 * One definition, read by the menu's hook below and by the row context menu's
 * open decision (objectstack#28434), so the two cannot disagree on a row.
 */
function gatedDataTableRowActions(
  schema: Pick<DataTableSchema, 'rowActionDefs' | 'onRowActionDef'>,
  mayInvoke: ReturnType<typeof useCapabilityGate>,
): RowActionDef[] {
  return Array.isArray(schema.rowActionDefs) && schema.onRowActionDef
    ? schema.rowActionDefs.filter((d) => mayInvoke(d.requiredPermissions) && !isActionSwitchedOff(d))
    : [];
}

/** The row's Delete handler, `undefined` for a row the host withholds it from (`isRowDeletable`). */
function rowDeleteHandlerOf(schema: DataTableSchema, row: any): DataTableSchema['onRowDelete'] {
  return schema.isRowDeletable?.(row) === false ? undefined : schema.onRowDelete;
}

/**
 * THE resolver of ONE row's "⋮" menu, read by {@link DataTableRowActionsMenu}
 * and by the row context menu this table opens when no host draws its own
 * (objectstack#28434): same gate, same predicates, same order.
 */
function useDataTableRowMenuPlan(schema: DataTableSchema, row: any): DataTableRowMenuPlan {
  const scope = usePredicateScope();
  /**
   * [ADR-0066 D4 / objectui#9623] The capability gate, applied ONCE to the
   * whole declared set so `plan.count` (the "⋮" trigger) and the items it
   * renders agree — the objectui#3562 invariant, and verbatim the posture
   * `plugin-grid`'s `RowActionMenu` already takes for the standalone grid.
   *
   * This surface filters its own action list instead of routing through
   * `ActionEngine.getActionsForLocation`, so the engine's gate never reached
   * it. That left `requiredPermissions` INERT on every `record_row` action a
   * data-table renders — the record page's related-list panel above all, which
   * feeds a child object's `record_row` actions in as `rowActionDefs`
   * (`RelatedRecordActionsBridge`). The record surface one level up gates the
   * same declaration correctly, off the SAME `<ActionProvider>` this hook
   * reads: the capability was on the page all along, this renderer just never
   * asked (objectui#9623, cloud#2224 — a plain member was offered Set as
   * Primary and read a 403 toast on click).
   *
   * A UI MIRROR of a decision the server still enforces, nothing more: unknown
   * capabilities fail OPEN (see `useCapabilityGate`), an EMPTY held set gates
   * normally, and the server remains the authority.
   *
   * Custom defs are only dispatchable when there is a handler to dispatch them
   * to, so an unhandled `rowActionDefs` contributes no items (unchanged).
   */
  const mayInvoke = useCapabilityGate();
  const customActions = useMemo(
    () => gatedDataTableRowActions(schema, mayInvoke),
    [schema.rowActionDefs, schema.onRowActionDef, mayInvoke],
  );
  return useMemo(
    () =>
      planDataTableRowMenu({
        onRowOpen: schema.onRowOpen,
        onRowEdit: schema.onRowEdit,
        onRowDelete: rowDeleteHandlerOf(schema, row),
        editPredicates: schema.rowEditPredicates,
        deletePredicates: schema.rowDeletePredicates,
        customActions,
        row,
        scope,
      }),
    [
      schema.onRowOpen,
      schema.onRowEdit,
      schema.onRowDelete,
      schema.isRowDeletable,
      schema.rowEditPredicates,
      schema.rowDeletePredicates,
      customActions,
      row,
      scope,
    ],
  );
}

/**
 * The row overflow ("⋮") menu for ONE row — trigger included, or nothing at all.
 *
 * A component per row rather than inline JSX in the row loop, because deciding
 * whether the trigger exists means evaluating THIS row's predicates, and that
 * needs a hook scope of its own (the row loop's arity is the page's row count).
 *
 * objectui#3562: the old guard asked whether HANDLERS were supplied
 * (`onRowEdit` / `onRowDelete` / `rowActionDefs`) while the items were filtered
 * a second time by their per-record predicates. Handlers present + every item
 * suppressed = a trigger that opens an empty box (measured at 128×10 with zero
 * `[role=menu]` children). The guard now counts the items that will actually
 * render, so the two can't disagree.
 *
 * The actions `<TableCell>` around this is NOT conditional: a row with no
 * surviving actions renders an empty cell, keeping every row aligned with the
 * `Actions` header — the same shape a table with no handlers at all has always
 * produced.
 */
const DataTableRowActionsMenu: React.FC<{
  schema: DataTableSchema;
  row: any;
  t: (key: string) => string;
}> = ({ schema, row, t }) => {
  const plan = useDataTableRowMenuPlan(schema, row);
  // Nothing to show → no trigger. An affordance that opens empty reads as a
  // broken page, which is the whole of #3562.
  if (plan.count === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          // Drawn on every row at rest, on every pointer type, in the muted
          // tone (objectstack#28923): an `Actions` header over a column of cells
          // that look empty until the pointer reaches a row reads as "no
          // actions". Full strength on row hover, on focus-within, on a
          // selected row, on its own keyboard focus, while its menu is open and
          // on a coarse pointer, where no hover will ever lift it. The tone is a
          // text colour, never an opacity. `RowActionMenu`
          // (`@object-ui/plugin-grid`, objectstack#28871) carries the same set.
          className="h-8 w-8 text-muted-foreground transition-colors group-hover/row:text-foreground group-focus-within/row:text-foreground group-data-[state=selected]/row:text-foreground data-[state=open]:text-foreground focus-visible:text-foreground pointer-coarse:text-foreground"
          onClick={(e) => e.stopPropagation()}
          aria-label={t('table.rowActions')}
          data-testid="data-table-row-actions"
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DataTableRowMenuItems schema={schema} row={row} t={t} plan={plan} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/**
 * The items of ONE row's "⋮" plan — Edit, the surviving custom actions,
 * Delete — for whichever menu content hosts them: {@link DataTableRowActionsMenu}
 * and the row context menu (objectstack#28434) render this one list.
 */
const DataTableRowMenuItems: React.FC<{
  schema: DataTableSchema;
  row: any;
  t: (key: string) => string;
  plan: DataTableRowMenuPlan;
}> = ({ schema, row, t, plan }) => (
  <>
    {plan.open && (
      <DropdownMenuItem onClick={() => schema.onRowOpen?.(row)} data-testid="data-table-row-open">
        <ChevronRight className="me-2 h-4 w-4 rtl:rotate-180" />
        {t('table.open')}
      </DropdownMenuItem>
    )}
    {plan.edit && (
      <DataTableBuiltinRowActionItem
        name="edit"
        predicates={schema.rowEditPredicates}
        row={row}
        icon={<Edit className="me-2 h-4 w-4" />}
        label={t('table.edit')}
        onSelect={(r) => schema.onRowEdit?.(r)}
      />
    )}
    {/* Child-object custom actions (e.g. a related list surfacing the
        child's `record_row` actions). Dispatched with the clicked row.
        Separators are placed off the SURVIVING groups, so a suppressed
        group can no longer leave a stray rule behind. */}
    {plan.custom.length > 0 && (plan.open || plan.edit) && <DropdownMenuSeparator />}
    {plan.custom.map((action) => (
      <DataTableRowActionItem
        key={action.name}
        action={action}
        row={row}
        onActionDef={schema.onRowActionDef}
      />
    ))}
    {plan.remove && (plan.open || plan.edit || plan.custom.length > 0) && <DropdownMenuSeparator />}
    {plan.remove && (
      <DataTableBuiltinRowActionItem
        name="delete"
        predicates={schema.rowDeletePredicates}
        row={row}
        icon={<Trash2 className="me-2 h-4 w-4" />}
        label={t('table.delete')}
        className="text-destructive focus:text-destructive"
        onSelect={(r) => schema.onRowDelete?.(r)}
      />
    )}
  </>
);

/**
 * The row context menu this table draws for ITSELF, when no host draws one
 * through `renderRowContextMenu` (objectstack#28434) — the related-list
 * tables, whose rows have this table's own "⋮" menu: Open (what a click on the
 * row does), then exactly that row's "⋮" items, from the same resolver. A list
 * whose rows lead to another record (`onRowOpen`, objectstack#46178) has Open,
 * the row's own record, among those items already.
 */
const DataTableRowContextMenuItems: React.FC<{
  schema: DataTableSchema;
  row: any;
  t: (key: string) => string;
}> = ({ schema, row, t }) => {
  const plan = useDataTableRowMenuPlan(schema, row);
  return (
    <>
      {!plan.open && schema.onRowClick && (
        <DropdownMenuItem onClick={() => schema.onRowClick?.(row)} data-testid="row-context-open">
          <ChevronRight className="me-2 h-4 w-4 rtl:rotate-180" />
          {t('table.open')}
        </DropdownMenuItem>
      )}
      {!plan.open && schema.onRowClick && plan.count > 0 && <DropdownMenuSeparator />}
      <DataTableRowMenuItems schema={schema} row={row} t={t} plan={plan} />
    </>
  );
};

/**
 * The selection modes this table implements — the renderer half of the spec's
 * `SelectionConfigSchema.type` vocabulary (`ui/view.zod.ts`). Kept as an
 * explicit export so a parity test can fail the moment either side moves
 * (#2941; template: plugin-grid `summary-spec-parity.test.ts`).
 */
export const SUPPORTED_SELECTION_MODES: ReadonlySet<string> = new Set(['none', 'single', 'multiple']);

type SelectionMode = 'none' | 'single' | 'multiple';

/**
 * Resolve the `selectable` prop — `boolean | 'single' | 'multiple'` (plus
 * `'none'` arriving verbatim from raw SDUI JSON) — to a selection mode.
 * `'single'` is a real mode (replace-on-select, no select-all), not a truthy
 * alias for `'multiple'`; collapsing the two rendered per-row checkboxes AND
 * a select-all header for `selection.type: 'single'` (#2941). Legacy `true`
 * and unrecognized truthy strings keep their historical multi-select meaning.
 */
function resolveSelectionMode(selectable: DataTableSchema['selectable'] | 'none'): SelectionMode {
  if (selectable === 'single') return 'single';
  if (selectable === 'none' || !selectable) return 'none';
  return 'multiple';
}

/**
 * Shared empty fallbacks for the `columns` / `data` props (objectui#4618).
 *
 * A destructuring default (`columns: rawColumns = []`) or an inline fallback
 * (`Array.isArray(raw) ? raw : []`) evaluates a FRESH array on every render, so
 * an absent prop churns identity on a schema that never changed. Downstream
 * that identity is a `useMemo` key and — for `columns` — a `useEffect` key whose
 * body writes state, which closes a self-sustaining render loop: the table's own
 * re-render regenerates the literal that scheduled it. Hoisting the empties to
 * module scope makes "absent" a stable value, so the memo and the effect see
 * what is actually true — nothing changed.
 *
 * Frozen so a consumer that mutates the array it was handed cannot corrupt the
 * shared instance for every other table on the page.
 */
/**
 * The last frozen column's edge while the rows are scrolled sideways under it
 * (objectstack#35548): a shadow, never a rule, and none at rest.
 */
const FROZEN_EDGE_SHADOW =
  'shadow-[4px_0_6px_-4px_rgba(0,0,0,0.18)] dark:shadow-[4px_0_6px_-4px_rgba(0,0,0,0.6)] rtl:shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.18)] dark:rtl:shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.6)]';

/**
 * The leading (selection / row-number) column's width, on every cell of that
 * column: 40px at any viewport and any column count (objectstack#35663).
 *
 * The table lays its columns out automatically, so a width is a request, not a
 * size. A plain `w-10` let the column shrink to its content once the columns
 * overflowed (the checkbox, 16px, flush against the list's left edge), and on
 * a table narrower than its box it took a share of the spare width with every
 * other fixed-width column (94px measured). `min-w-10` holds the floor; the
 * `1%` width makes it a percentage column, which auto layout sizes to its
 * minimum and never hands spare width while a fixed or auto column takes it
 * (the `fitContent` columns below use the same `1%`).
 */
const LEADING_CELL_WIDTH = 'w-[1%] min-w-10';
/**
 * The checkbox's place in the leading cell without row numbers: 16px in, the
 * list page's one left edge, 8px before the first column (16 + 16 + 8 = 40).
 */
const LEADING_CELL_INSET = 'ps-4 pe-2';

const EMPTY_COLUMNS = Object.freeze([]) as unknown as DataTableSchema['columns'];
const EMPTY_ROWS = Object.freeze([]) as unknown as DataTableSchema['data'];

/**
 * Value-equality over two normalized column lists (objectui#4618).
 *
 * The prop→state sync below re-seeds `columns` whenever `initialColumns` is a
 * new object. That is the right trigger for a real change and the wrong one for
 * identity churn, which every consumer that derives its columns per render
 * produces — `ObjectDataTable` and both dashboard surfaces build the node fresh
 * on each of their renders. Comparing the values instead lets the sync stay
 * exactly as eager as before for genuine edits (a renamed header, an added
 * column, a hidden one) while a re-derived-but-identical list costs nothing.
 *
 * Shallow per column, on purpose: column entries carry render functions
 * (`cell`, `render`), and comparing those by identity is what the sync already
 * did — deep-comparing them is neither possible nor wanted.
 */
function columnsAreEquivalent(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((col, i) => {
    const other = b[i];
    if (col === other) return true;
    if (!col || !other || typeof col !== 'object' || typeof other !== 'object') return false;
    const left = col as Record<string, unknown>;
    const right = other as Record<string, unknown>;
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    return keys.every((k) => Object.is(left[k], right[k]));
  });
}

/** The value a column holds for a row: the producer's reader, else the row's own key. */
function columnValueOf(row: any, col: TableColumn): any {
  return col.cellValue ? col.cellValue(row) : row[col.accessorKey];
}

/**
 * Is the column under `accessorKey` MASKED (objectui#10657)? The one reading
 * of `TableColumn.masked` for the table's client search, its client sort and
 * its sort controls. The producer decides the flag; this only reads it.
 *
 * It reads the columns the producer handed the table on THIS render, not the
 * `columns` state. That state is re-seeded from them one commit later, and it
 * drops a column the reader hid. So a flag the producer has just stamped
 * counts at once, and a hidden column keeps its answer.
 *
 * Fail closed: a key that names none of those columns cannot be told apart
 * from a masked one, so it answers `true`.
 */
function isMaskedColumnKey(columns: readonly TableColumn[], accessorKey: string): boolean {
  const column = columns.find((col) => col?.accessorKey === accessorKey);
  return !column || column.masked === true;
}

/**
 * A row tint reaching the row's STICKY cells (objectui#12375).
 *
 * A row may carry a tint as the `--os-row-tint` custom property: `ObjectGrid`'s
 * `rowColor` does, through `rowClassName` (`useRowColor` in
 * `@object-ui/plugin-grid`). The row paints it through its own background, but
 * a sticky cell paints an opaque `bg-background` of its own, because content
 * scrolls beneath it, so the tint stopped at the selection checkbox, the row
 * number and every frozen column. This layers the same tint over that opaque
 * fill as a background image: the cell shows the row's colour and stays
 * opaque in both themes, even where the tint itself is translucent.
 *
 * Every row sets `--os-row-tint: transparent` unless its `rowClassName` sets a
 * tint, and suspends it while hovered or selected, when the row's own fill
 * gives way to the hover and selection fills. So an untinted row's sticky
 * cells paint `bg-background` alone, as before, and a tint never outlives the
 * row's own. A right-pinned column's cells carry the same literal from their
 * producer (`ObjectGrid`'s right-pinned cell classes).
 *
 * One complete literal: Tailwind v4 builds only from scanned source text.
 */
const STICKY_ROW_TINT =
  'bg-[image:linear-gradient(var(--os-row-tint,transparent),var(--os-row-tint,transparent))]';

/**
 * Whether `target` sits in a `selector` element that does NOT contain `row`:
 * an overlay portalled out of the row whose React events still bubble to it
 * (objectstack#26679). A table drawn inside a dialog is inside that dialog
 * too, so the dialog it sits in is not one the click came from.
 */
function portalledFrom(target: HTMLElement, row: Element, selector: string): boolean {
  const overlay = target.closest(selector);
  return !!overlay && !overlay.contains(row);
}

/**
 * objectui#13188 — whether the viewer has selected text that touches `el`.
 * A drag that selects text ends in a `click` on the row or cell it started
 * in, so the row's open-record and the cell's start-edit read this first
 * and stand down: the gesture was a selection, not an activation. A plain
 * click collapses any earlier selection on mousedown, so it still activates.
 */
function hasTextSelectionIn(el: Element): boolean {
  const selection = typeof window !== 'undefined' ? window.getSelection() : null;
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  if (selection.toString().trim() === '') return false;
  return selection.getRangeAt(0).intersectsNode(el);
}

/**
 * objectstack#28434 — where a right-click on a row keeps the BROWSER's menu
 * rather than the row's: on a link (open in new tab, copy link address), on an
 * input, a picker or a cell in edit mode (paste, spell check), and whenever the
 * viewer has selected text in the row (copy), so copying from a list keeps
 * working. Also on an overlay a row hosts, portalled above it (its "⋮" menu, a
 * dialog it opened), whose events still bubble to the row through React.
 */
function keepsBrowserContextMenu(target: HTMLElement, row: HTMLElement): boolean {
  return Boolean(
    target.closest('a[href]')
    || target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    || target.closest('[data-editing-cell]')
    || hasTextSelectionIn(row)
    || target.closest('[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')
    || portalledFrom(target, row, '[role="dialog"]')
    || portalledFrom(target, row, '[role="alertdialog"]'),
  );
}

/**
 * The scroll box's scrollbar while the table is wider than the box
 * (objectstack#35446): drawn at rest in the theme's muted foreground, the
 * colour the shared hover-only bar (`HOVER_SCROLLBAR_CLASSES`) turns on hover,
 * and as thin. Marked important for the same reason that one is: a host may
 * theme every scrollbar with an unlayered `*` rule. One complete literal:
 * Tailwind builds only from scanned source text.
 */
const SIDEWAYS_SCROLLBAR_CLASSES =
  '[scrollbar-width:thin]! [scrollbar-color:var(--color-muted-foreground)_transparent]!';

/**
 * A right-pinned column: its sticky utilities arrive on `col.className` (the
 * auto-pinned row-actions column, and an author's `pinned: 'right'`, both
 * from `ObjectGrid`; a host's own column may still spell the side `right-0`).
 * "Right" is where the pin sits in a left-to-right page: it is the end side, the
 * left in a right-to-left one.
 */
function isPinnedRightColumn(col: { className?: unknown }): boolean {
  return typeof col.className === 'string'
    && /\bsticky\b/.test(col.className)
    && /\b(?:end|right)-0\b/.test(col.className);
}

/**
 * The attribute an auto-sized column's header label and display cells carry,
 * naming the column (its `accessorKey`), so the auto-width estimate can read
 * back what they drew (objectui#11682). The two JSX sites spell it literally;
 * the read below selects by this constant.
 */
const AUTO_WIDTH_ATTR = 'data-auto-width-key';

/**
 * The narrowest an auto-sized foreign-key column is drawn in an editable
 * table, where its cells edit through the record picker (objectstack#34601):
 * room for the picker's trigger to show a name. The same width `GridField`
 * (`@object-ui/fields`) gives its lookup columns, `MIN_WIDTH_BY_TYPE.lookup`;
 * this layer cannot import that package, so the value is spelled here.
 */
const LOOKUP_PICKER_MIN_WIDTH = 168;

/**
 * The column an auto-width target names: only one the estimate sizes (no
 * explicit `width`, not `fitContent`), and never a masked one, whose values
 * the estimate does not read (objectui#10657). A chip column is read with an
 * explicit `width` too: its chips floor that width (objectui#12708).
 */
function autoWidthKey(col: TableColumn): string | undefined {
  return (!col.width || col.chips === true) && !col.fitContent && !col.masked ? col.accessorKey : undefined;
}

/**
 * What an auto-sized column's header and cells DREW, read back from the
 * rendered table (objectui#11682). Keyed by `accessorKey`.
 */
type DrawnColumnSizes = {
  /** Longest drawn cell text, in characters: the estimate's input where nothing is laid out. */
  chars: Record<string, number>;
  /**
   * Width, in px, that renders the column's widest drawn cell and its header
   * whole, padding and borders included; `null` where nothing is laid out
   * (no layout engine, or a table inside a hidden panel).
   */
  px: Record<string, number> | null;
  /**
   * The same width for the display cells alone, header left out: a chip
   * column's floor is its widest drawn chip (objectui#12708). `null` exactly
   * where `px` is.
   */
  cellPx: Record<string, number> | null;
};

/**
 * The elements the drawn-size read measures: this table's own header labels
 * and display cells, never a nested table's (each match is a direct child of
 * one of THIS table's header or body cells).
 */
function drawnSizeTargets(
  headerRow: HTMLTableRowElement | null,
  body: HTMLTableSectionElement | null,
): { heads: HTMLElement[]; cells: HTMLElement[] } {
  return {
    heads: headerRow ? Array.from(headerRow.querySelectorAll<HTMLElement>(`:scope > th > div > [${AUTO_WIDTH_ATTR}]`)) : [],
    cells: body ? Array.from(body.querySelectorAll<HTMLElement>(`:scope > tr > td > [${AUTO_WIDTH_ATTR}]`)) : [],
  };
}

/**
 * Everything a drawn-size read depends on: each target's column, its text,
 * and the classes of the cell around it (they set its font and padding: the
 * row density, a staged edit's weight). An equal signature means an equal
 * read, so the measurement is skipped.
 */
function drawnSizeSignature(targets: readonly HTMLElement[]): string {
  const firstBoxClass = new Map<string, string>();
  const parts: string[] = [];
  for (const el of targets) {
    const key = el.getAttribute(AUTO_WIDTH_ATTR) ?? '';
    const box = el.closest('th, td');
    const boxClass = `${box?.tagName ?? ''} ${box?.className ?? ''}`;
    const slot = `${box?.tagName ?? ''}:${key}`;
    if (!firstBoxClass.has(slot)) firstBoxClass.set(slot, boxClass);
    parts.push(key, el.textContent ?? '', firstBoxClass.get(slot) === boxClass ? '' : boxClass);
  }
  return JSON.stringify([...firstBoxClass.entries(), ...parts]);
}

/**
 * The box a target is drawn in, and the element that spans that box's content
 * width: a display cell is itself `w-full` in its `td`; a header label sits
 * in the `th`'s full-width row (`th > div > label`).
 */
function drawnSizeBox(el: HTMLElement): { box: Element | null; span: Element | null } {
  const box = el.closest('th, td');
  return { box, span: box?.tagName === 'TH' ? el.parentElement : el };
}

/**
 * Read what the targets drew. The text lengths are read always; the widths
 * only where the page is laid out.
 *
 * A column's width is its widest target's NATURAL width (the content on one
 * line, at `max-content`) plus the space its cell keeps around the content.
 * That space is MEASURED (the cell's width less its content box's), never
 * read off the computed padding: under the table's collapsed borders a cell
 * beside a frozen column's 2px rule carries half of it, which no computed
 * style of its own reports. One layout reads the boxes, one reads the probe,
 * and each target's own inline width is restored at once, inside the same
 * task, so no frame is ever painted with the probe in place. The targets
 * carry no React-managed `style`, so the probe and its removal are invisible
 * to React.
 */
function measureDrawnColumnSizes(heads: readonly HTMLElement[], cells: readonly HTMLElement[]): DrawnColumnSizes {
  const chars: Record<string, number> = {};
  for (const el of cells) {
    const key = el.getAttribute(AUTO_WIDTH_ATTR) ?? '';
    const len = (el.textContent ?? '').length;
    if (!(key in chars) || len > chars[key]) chars[key] = len;
  }
  const targets = [...heads, ...cells];
  const insets = targets.map((el) => {
    const { box, span } = drawnSizeBox(el);
    if (!box || !span) return 0;
    const inset = box.getBoundingClientRect().width - span.getBoundingClientRect().width;
    return Number.isFinite(inset) && inset > 0 ? inset : 0;
  });
  const saved = targets.map((el) => el.style.width);
  for (const el of targets) el.style.width = 'max-content';
  const natural = targets.map((el) => el.getBoundingClientRect().width);
  targets.forEach((el, i) => { el.style.width = saved[i]; });
  if (!natural.some((w) => Number.isFinite(w) && w > 0)) return { chars, px: null, cellPx: null };
  const px: Record<string, number> = {};
  const cellPx: Record<string, number> = {};
  targets.forEach((el, i) => {
    const key = el.getAttribute(AUTO_WIDTH_ATTR) ?? '';
    const need = Math.ceil((Number.isFinite(natural[i]) ? natural[i] : 0) + insets[i]);
    if (!(key in px) || need > px[key]) px[key] = need;
    if (i >= heads.length && (!(key in cellPx) || need > cellPx[key])) cellPx[key] = need;
  });
  return { chars, px, cellPx };
}

function sameNumberRecord(a: Record<string, number> | null, b: Record<string, number> | null): boolean {
  if (a === null || b === null) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

function sameDrawnSizes(a: DrawnColumnSizes, b: DrawnColumnSizes): boolean {
  return sameNumberRecord(a.chars, b.chars) && sameNumberRecord(a.px, b.px) && sameNumberRecord(a.cellPx, b.cellPx);
}

/**
 * Enterprise-level data table component with Airtable-like features.
 *
 * Provides comprehensive table functionality including:
 * - Multi-column sorting (ascending/descending/none)
 * - Real-time search across all columns
 * - Pagination with configurable page sizes
 * - Row selection with persistence across pages (multi-select), or
 *   replace-on-select when the view declares `selection.type: 'single'`
 * - CSV export of filtered/sorted data
 * - Row action buttons (edit/delete)
 * 
 * @example
 * ```json
 * {
 *   "type": "data-table",
 *   "pagination": true,
 *   "searchable": true,
 *   "selectable": true,
 *   "sortable": true,
 *   "exportable": true,
 *   "rowActions": true,
 *   "columns": [
 *     { "header": "ID", "accessorKey": "id", "width": "80px" },
 *     { "header": "Name", "accessorKey": "name" }
 *   ],
 *   "data": [
 *     { "id": 1, "name": "John Doe" }
 *   ]
 * }
 * ```
 * 
 * @param {Object} props - Component props
 * @param {DataTableSchema} props.schema - Table schema configuration
 * @returns {JSX.Element} Rendered data table component
 */
/**
 * The hint under the mouse is the text the cell SHOWS, so that a cut-off text
 * can be read in full; a cell that shows no text has none (objectstack#44685).
 * It is read off the drawn cell when the mouse enters: a column's `cell` may
 * draw anything, and the stored value is a code the reader has never seen
 * (`own_use` under "Own Use", `H87` under "piece"). `innerText`, for it keeps
 * two badges apart; a DOM without layout has `textContent` only. A `title` that
 * a cell renderer sets on its own element stands: the browser shows the innermost.
 */
function showCellHint(event: React.MouseEvent<HTMLElement>): void {
  const cell = event.currentTarget;
  const drawsEmpty = cell.querySelector('[data-slot="empty-value"]') !== null;
  const text = drawsEmpty ? '' : (cell.innerText ?? cell.textContent ?? '').trim();
  if (text === '') cell.removeAttribute('title');
  else cell.title = text;
}

/** The node is reused for another row or column: it keeps no hint once the mouse is gone. */
function clearCellHint(event: React.MouseEvent<HTMLElement>): void {
  event.currentTarget.removeAttribute('title');
}

/**
 * objectstack#35684 — why a selected cell opens no editor, drawn on the cell
 * when an edit is asked of it. It takes no focus (typing carries on in the
 * cell) and closes on the next key, press or selection.
 */
function CellNotice({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  return (
    <Popover open onOpenChange={(open) => { if (!open) onDismiss(); }}>
      <PopoverAnchor asChild>
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-0" />
      </PopoverAnchor>
      <PopoverContent
        role="status"
        data-testid="cell-readonly-reason"
        side="bottom"
        align="start"
        sideOffset={2}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-auto max-w-xs px-2.5 py-1.5 text-xs"
      >
        {text}
      </PopoverContent>
    </Popover>
  );
}

/**
 * objectstack#36015 — the selected cell's "open" button: drawn only while the
 * cell draws something that opens (a link, a referenced record's chip, an
 * image), shown when the pointer is over the cell. A plain click on that
 * thing only selected the cell; this opens it. It takes no focus, so typing
 * carries on in the cell, and the keyboard's way is Ctrl/Cmd+Enter.
 */
function CellOpenButton({ label, onOpen }: { label: string; onOpen: (cell: HTMLElement) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [cell, setCell] = useState<HTMLElement | null>(null);
  const [opens, setOpens] = useState(false);
  useLayoutEffect(() => {
    const host = ref.current?.closest<HTMLElement>('td') ?? null;
    setCell(host);
    if (!host) return undefined;
    // A referenced record's name is read after the cell first draws, and its
    // chip becomes a link only then.
    const measure = () => setOpens(firstCellOpener(host) !== null);
    measure();
    if (typeof MutationObserver === 'undefined') return undefined;
    const observer = new MutationObserver(measure);
    observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    return () => observer.disconnect();
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      data-testid="cell-open-button"
      className={cn(
        'absolute end-1 top-1/2 z-20 size-5 -translate-y-1/2 items-center justify-center rounded border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity hover:text-foreground group-hover/cell:opacity-100',
        opens ? 'flex' : 'hidden',
      )}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        if (cell) onOpen(cell);
      }}
    >
      <SquareArrowOutUpRight className="size-3" aria-hidden="true" />
    </button>
  );
}

/**
 * objectstack#36015 — a reference cell's edit button: drawn while the pointer
 * is over the cell, and while the cell is selected, when the cell opens an
 * editor. `editable` is asked when the pointer enters the cell or the cell is
 * selected, never per render. It takes no focus, so typing carries on in the
 * cell; the keyboard's ways in are Enter, F2 and typing.
 */
function CellEditButton({
  label,
  selected,
  editable,
  onEdit,
}: {
  label: string;
  selected: boolean;
  editable: () => boolean;
  onEdit: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  // objectstack#35689 — the pointer that pressed the button for the click that
  // follows, cleared by that click. A touch never selects the cell, so on a
  // cell not selected the button is never drawn for it, and one it lands on
  // anyway (drawn for a mouse before) edits nothing.
  const pressedByRef = useRef('');
  const [allowed, setAllowed] = useState(false);
  useLayoutEffect(() => {
    if (selected) setAllowed(editableRef.current());
  }, [selected]);
  useEffect(() => {
    const host = ref.current?.closest<HTMLElement>('td');
    if (!host) return undefined;
    const measure = (e: PointerEvent) =>
      setAllowed(e.pointerType === 'touch' && !selectedRef.current ? false : editableRef.current());
    host.addEventListener('pointerenter', measure);
    return () => host.removeEventListener('pointerenter', measure);
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      data-testid="cell-edit-button"
      className={cn(
        'absolute end-1 top-1/2 z-20 size-5 -translate-y-1/2 items-center justify-center rounded border bg-background text-muted-foreground shadow-sm transition-opacity hover:text-foreground',
        allowed ? 'flex' : 'hidden',
        selected ? 'opacity-100' : 'opacity-0 group-hover/cell:opacity-100',
      )}
      onPointerDown={(e) => { pressedByRef.current = e.pointerType; }}
      onMouseDown={(e) => e.preventDefault()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        // objectstack#35689 — a tap on an unselected cell edits nothing in
        // place. On the button it does nothing at all: the row's click ignores
        // a click on a button, so the tap opens no record either (a tap beside
        // the button opens it). The press is read once: a later click with no
        // pointer of its own (assistive tech) is not taken for this touch.
        const pressedBy = pressedByRef.current;
        pressedByRef.current = '';
        const pointer = (e.nativeEvent as PointerEvent).pointerType || pressedBy;
        if (!selected && pointer === 'touch') return;
        e.stopPropagation();
        onEdit();
      }}
    >
      <Pencil className="size-3" aria-hidden="true" />
    </button>
  );
}

/**
 * objectstack#35685 — why a list cell's save was refused, said on that cell:
 * the server's reasons, one line each, and, when the refusal names a field the
 * list cannot edit, the way to the record where it can be finished. With
 * `notExecuted` the line says the save was not submitted (objectstack#43218):
 * a warning, with no "Save failed" in front of it.
 */
function CellSaveFailure({
  lines,
  title,
  openRecordLabel,
  onOpenRecord,
  onDismiss,
  notExecuted = false,
}: {
  lines: readonly string[];
  title: string;
  notExecuted?: boolean;
  openRecordLabel: string;
  onOpenRecord?: (e: React.MouseEvent) => void;
  onDismiss: () => void;
}) {
  return (
    <Popover open onOpenChange={(open) => { if (!open) onDismiss(); }}>
      <PopoverAnchor asChild>
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-0" />
      </PopoverAnchor>
      <PopoverContent
        role="alert"
        data-testid="cell-save-failure"
        side="bottom"
        align="start"
        sideOffset={2}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className={cn(
          'w-auto max-w-xs space-y-1 px-2.5 py-1.5 text-xs',
          notExecuted && 'border-warning/40 bg-warning-subtle',
        )}
      >
        <div className={cn('flex items-start gap-1.5', notExecuted ? 'text-warning-subtle-foreground' : 'text-destructive')}>
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-none" />
          {lines.length === 1 ? (
            <span className="min-w-0 break-words">{notExecuted ? lines[0] : `${title}: ${lines[0]}`}</span>
          ) : (
            <div className="min-w-0 break-words">
              <span>{title}:</span>
              <ul className="list-disc ps-4">
                {lines.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </div>
          )}
        </div>
        {onOpenRecord && (
          <button
            type="button"
            data-testid="cell-save-open-record"
            className="text-primary underline-offset-2 hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              onOpenRecord(e);
            }}
          >
            {openRecordLabel}
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

const DataTableRenderer = ({ schema }: { schema: DataTableSchema }) => {
  const {
    caption,
    // Module-scope empties, never `[]` literals — see EMPTY_COLUMNS/EMPTY_ROWS.
    columns: rawColumns = EMPTY_COLUMNS,
    data: rawData = EMPTY_ROWS,
    pagination = true,
    pageSize: initialPageSize = 10,
    pageSizeOptions,
    manualPagination = false,
    rowCount,
    page: controlledPage,
    onPageChange,
    onPageSizeChange,
    manualSorting = false,
    sort: controlledSort,
    onSortChange,
    searchable = true,
    manualSearch = false,
    search: controlledSearch,
    onSearchChange,
    selectable: selectableProp = false,
    showSelectionCount = true,
    selectionResetKey,
    sortable = true,
    exportable = false,
    rowActions = false,
    resizableColumns = true,
    reorderableColumns = true,
    editable: editableProp = false,
    keyboardNavigation: keyboardNavigationProp = false,
    rowClassName,
    rowStyle,
    className,
    cellClassName,
    frozenColumns = 0,
    showRowNumbers = false,
    showAddRow = false,
    borderless = false,
    disableInnerScroll = false,
    rowGroups,
    summaryRow,
    floatingBar,
    isRowEditable,
    // Read ONLY to diagnose it. `data-table` does not resolve `bind` and the
    // objectui#6575 ruling is explicit that it must not start — see
    // `dataTableBindDiagnostic.ts`.
    bind: authoredBind,
  } = schema;

  // objectstack#35684 — the select-first cell model, when a host mounted one
  // (`GridCellSelection`): a click selects a cell, an editor opens on
  // double-click, Enter, F2 or typing (Space too), and each committed cell
  // saves at once (objectstack#35685). It needs the
  // arrow keys, so it turns the roving-cell navigation on.
  const cellSelection = useGridCellSelection();
  // objectstack#35876 — a sortable header opens the column menu instead of
  // sorting, when a host mounted `GridHeaderMenu`.
  const headerOpensMenu = useGridHeaderMenu();
  const describeColumn = useGridColumnDescription();
  // objectstack#47644 — the columns a host named long texts (`GridLongText`).
  const longTextKeys = useGridLongText();
  const selectFirst = cellSelection !== null;
  // objectstack#35827 — the table has one way to edit: select-first, each
  // committed cell saved at once through `onRowSave` (objectstack#35685). The
  // staged model (click-to-edit, a pending-changes bar, "Save All",
  // `onBatchSave`) is retired, so `editable` takes effect only where both are
  // there; anywhere else the table draws read-only and says why once
  // (`describeUnsavableEditable`), instead of holding an edit nothing sends.
  // `ObjectGrid` mounts the model and its own write for every grid it renders
  // editable.
  const autosaves = selectFirst && typeof schema.onRowSave === 'function';
  const editable = editableProp && autosaves;
  const keyboardNavigation = keyboardNavigationProp || selectFirst;

  // 'single' caps the selection at one row (replace-on-select) and drops the
  // select-all header; every truthy legacy value keeps meaning 'multiple'.
  const selectionMode = resolveSelectionMode(selectableProp);
  const selectable = selectionMode !== 'none';
  /**
   * objectui#12423 — the row's LEADING cell is one cell. With selection on it
   * holds the checkbox, always shown (objectstack#35663: no host turns row
   * numbers on by default any more). A host that opts into `showRowNumbers`
   * gets the number too: the number by default, the checkbox on row hover, on
   * focus-within, on a coarse pointer (no hover to reveal it) and on every row
   * while anything is selected. The two are swapped by CSS classes on one
   * fixed-width cell, never mounted and unmounted, so nothing shifts. Without
   * selection it is the row-number cell alone, as before.
   */
  const leadingCellCount = selectable || showRowNumbers ? 1 : 0;

  // Ambient design-surface affordance: when a host (Studio) provides it, render
  // a trailing "+ add field" column header. `null` for every runtime table, so
  // existing tables render unchanged.
  const fieldAuthoring = useGridFieldAuthoring();
  const addColumnEnabled = !!(fieldAuthoring?.onAddColumn || fieldAuthoring?.onAddColumnFrom);
  const editColumnEnabled = !!fieldAuthoring?.onEditColumn;
  // A host that takes the header click (Studio selects the field) asks for a
  // visible caret onto the column menu, so sort and hide stay one click away.
  const columnMenuLabel = fieldAuthoring?.columnMenuLabel;
  // The table already implements column drag-reorder; a design host enables it by
  // providing onReorderFields (to persist the order to the object's field metadata).
  const reorderEnabled = reorderableColumns || !!fieldAuthoring?.onReorderFields;

  // i18n support for pagination labels
  const { t } = useTableTranslation();
  // The id of the inline date editor's impossible-day notice (objectui#10625).
  // One per table: at most one cell is in edit mode at a time.
  const impossibleDayNoticeId = React.useId();
  // The DISPLAY locale, not the UI language: an English UI with a `de-CH`
  // display locale reads `4.3.2020`, never `3/4/2020` (objectui#10442). The
  // hook's own fallback chain answers when no tenant locale is configured, so
  // nothing here adds a second one.
  const displayLocale = useDisplayLocale();

  /**
   * Format a cell value for display. ISO date / datetime strings are
   * formatted in the display locale (`useDisplayLocale()`), the one channel
   * every date renderer reads (e.g. zh-CN → 2024/12/15, en-US → 12/15/2024).
   * Non-date values are returned untouched.
   */
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
  const formatCellValue = React.useCallback((value: unknown): unknown => {
    if (typeof value !== 'string' || value.length < 8) return value;
    if (!ISO_DATE_RE.test(value)) return value;
    // A VALIDITY check only: an unparsable string keeps rendering as itself
    // rather than as the shared functions' dash. The value handed on below is
    // the STRING, never a `Date` built from `ts` — a pre-built `Date` is an
    // instant the shared parse step leaves alone, so a date-only value reached
    // it as UTC midnight and rendered one day early west of UTC (objectui#10183).
    const ts = Date.parse(value);
    if (Number.isNaN(ts)) return value;
    const hasTime = value.includes('T');
    try {
      // The datetime half is `formatDateTime`'s DEFAULT style — the one home
      // for this convention (objectui#7443). It used to be a third,
      // independently authored `Intl.DateTimeFormat` bag here, close to but
      // not derived from the shared function. Byte-identical in en-US, zh and
      // de-DE, so no table cell changes.
      if (hasTime) return formatDateTime(value, { locale: displayLocale });
      // The DATE-only half is `formatDate`'s DEFAULT style — the same one home,
      // one type over (`c15d7eca6`, maintainer ruling A). It used to build its
      // own `Intl.DateTimeFormat` bag here, which asked for `year: 'numeric'`
      // unconditionally while `formatDate` drops the year INSIDE the current
      // year on purpose; so one table showed two faces for one value, picked by
      // which path the cell happened to take. Current-year cells move with this
      // (`Jul 4, 2026` → `Jul 4`, matching the `date` field cell beside them);
      // past-year cells are byte-identical, which is why the split went
      // unnoticed. A column that genuinely wants the year on every row is an
      // explicit `format` style honoured by both paths, never a second bag.
      //
      // `undefined` in the positional slot is how the published signature
      // `formatDate(value, style?, options?)` asks for the default face; the
      // positional argument outranks `options.style` (objectui#7745).
      return formatDate(value, undefined, { locale: displayLocale });
    } catch {
      return value;
    }
  }, [displayLocale]);

  // Ensure data is always an array – provider config objects or null/undefined
  // must not reach array operations like .filter() / .some(). The non-array
  // fallback is the shared empty, so a provider-config schema does not re-key
  // every downstream memo on each render (objectui#4618).
  //
  // This branch is ALSO the objectui#6665 defect: it swallows an AUTHORED
  // non-array as quietly as an absent key — a `${...}` expression string, a
  // number, an object, a `null`. The behaviour is deliberate and unchanged
  // here; the second effect below is what stops it being silent.
  //
  // objectui#12620 — a grouped table draws the rows of its `rowGroups`, in
  // group order, and `data` is not read.
  const groupSourceRows = useMemo(
    () => (rowGroups ? rowGroups.flatMap((group) => group.rows) : null),
    [rowGroups],
  );
  const data = groupSourceRows ?? (Array.isArray(rawData) ? rawData : EMPTY_ROWS);

  // objectui#6575 — say out loud that an authored `bind` was ignored.
  //
  // Channel: the one `plugin-grid` already uses for "you declared it, the
  // renderer dropped it" — a `useEffect` keyed on the schema slice and one
  // `console.warn` (see `columnSpellingDiagnostics.ts`) — rather than a second,
  // differently-shaped one. `data` is in the key because the message's
  // consequence clause is measured against the rows actually resolved.
  const bindDiagnosticBlockType = (schema as { type?: unknown }).type;
  const bindDiagnosticId = (schema as { id?: unknown }).id;
  useEffect(() => {
    const message = describeIgnoredBind(authoredBind, data, {
      blockType: bindDiagnosticBlockType,
      id: bindDiagnosticId,
      caption,
    });
    if (message) console.warn(message);
  }, [authoredBind, data, bindDiagnosticBlockType, bindDiagnosticId, caption]);

  // objectui#6665 — say out loud that a non-array `data` was dropped.
  //
  // The SAME channel as the effect above (one module, one `console.warn`, an
  // effect key as the rate limit) asking a DIFFERENT question: these nodes
  // carry no `bind` at all, so the #6575 predicate is correctly silent on them.
  // A second effect rather than a wider key on that one, because the two
  // judgements are independent and #6575's key is pinned by its own tests.
  //
  // The message is computed in render and IS the effect key, rather than the
  // effect being keyed on `rawData`. Two reasons, and neither is style:
  //   - `data` (the collapsed value) cannot be the key — it is already
  //     `EMPTY_ROWS` for every value this diagnostic fires on, so one bad value
  //     replaced by another would not re-key and the second would go unsaid.
  //   - `rawData` cannot be the key either — an authored OBJECT is a fresh
  //     reference on every render that rebuilds the node, which would print the
  //     same line again and again. Keying on the message keeps the ceiling this
  //     module documents: one line per distinct authoring bug.
  const nonArrayDataMessage = describeNonArrayData(rawData, {
    blockType: bindDiagnosticBlockType,
    id: bindDiagnosticId,
    caption,
  });
  useEffect(() => {
    if (nonArrayDataMessage) console.warn(nonArrayDataMessage);
  }, [nonArrayDataMessage]);

  // objectstack#35827 — say out loud that an `editable` the table cannot save
  // was refused (see `editable` above). Keyed on the message, as above: one
  // line per distinct misconfiguration.
  const unsavableEditableMessage = describeUnsavableEditable(
    editableProp,
    { selectFirst, rowSave: typeof schema.onRowSave === 'function' },
    { blockType: bindDiagnosticBlockType, id: bindDiagnosticId, caption },
  );
  useEffect(() => {
    if (unsavableEditableMessage) console.warn(unsavableEditableMessage);
  }, [unsavableEditableMessage]);

  // The adapter reads ONLY the column keys `TableColumn` DECLARES. Both
  // undeclared aliases are now retired: `label` (objectui#5351) and `name`
  // (objectui#5120, this change).
  //
  // These two lines used to normalize each column as
  // `header: col.header || col.label` and
  // `accessorKey: col.accessorKey || col.name` — two undeclared aliases for two
  // declared keys. `TableColumn` (`packages/types/src/data-display.ts`) declares
  // `header: string` and `accessorKey: string`; it declares neither. So the
  // declared surface admitted one spelling while the runtime admitted two, which
  // is the second de-facto contract AGENTS.md #0.1 forbids, and the 2026-08-20
  // ruling settled the direction for the whole family: retire the consumer-side
  // alias, unify the producers.
  //
  // Where the translation went — `columnIdentity` / `columnHeader` in
  // `@object-ui/core`, called by each producer BEFORE delivery:
  //   `ObjectDataTable.normalizeColumns`  (`@object-ui/plugin-dashboard`)
  //   `RelatedList.normalizeColumn`       (`@object-ui/plugin-detail`)
  //   `ObjectGrid.generateColumns`        (`@object-ui/plugin-grid`, since #5068)
  // Metadata vocabulary in, adapter vocabulary out; one translation, one place —
  // and that place is each producer, never here. A `{ name, label }` column
  // arriving through any of the three still renders: its producer resolved the
  // identity into `accessorKey` before the adapter ever saw it. What no longer
  // resolves is `name` on a column authored DIRECTLY onto a `data-table` node,
  // which is the accepted-set narrowing objectui#5120 rules and ships.
  //
  // The instruction corpus moved in the SAME commit, which is the whole reason
  // this step could be taken: `skill-guide-data-table-binding.test.tsx` lifts the
  // fenced JSON out of the published guides at run time and renders it, so the
  // guides are executable fixtures rather than prose. Both now teach
  // `{ header, accessorKey }`:
  //   skills/objectui/guides/data-integration.md
  //   skills/objectui/guides/schema-expressions.md
  // Retiring the runtime ahead of the instruction would have left the platform
  // refusing a spelling it still shipped, and the failure it teaches into is the
  // illegible one: a header over blank cells (pinned in
  // `data-table-declared-column-keys.test.tsx`).
  const initialColumns = useMemo(() => {
    return rawColumns.map((col: any) => ({
      ...col,
      accessorKey: col.accessorKey,
    }));
  }, [rawColumns]);

  // What each auto-sized column's cells DREW (objectui#11682), keyed by
  // `accessorKey` and read back from the rendered table by the layout effect
  // that drives `readDrawnSizesRef` below. `null` until the table has drawn.
  const [drawnSizes, setDrawnSizes] = useState<DrawnColumnSizes | null>(null);

  // Auto-size columns: estimate width from header and data content for columns without explicit widths
  const autoSizedWidths = useMemo(() => {
    const widths: Record<string, number> = {};
    // Spelled identically to `initialColumns` above — the auto-width pass must
    // measure the SAME columns the table renders, so the two reads move
    // together (objectui#5351 retired `header`'s alias, objectui#5120 `name`'s).
    const cols = rawColumns.map((col: any) => ({
      header: col.header,
      accessorKey: col.accessorKey,
      width: col.width,
      fitContent: col.fitContent,
      masked: col.masked === true,
      // objectstack#34601 — a foreign-key column whose cells edit opens the
      // record picker; see `pickerFloor` below.
      pickerEdits: editable && col.foreignKey === true && col.editable !== false,
    }));
    // objectstack#34601 — the floor of a column whose editor is the record
    // picker: sized from the short names its cells draw, an editable lookup
    // column left the picker's trigger a few dozen px, and the open list cut
    // every name. Only the estimate is floored: an explicit width (an author's
    // pin, a user's resize) is skipped above it and drawn as written.
    const pickerFloor = (col: { pickerEdits: boolean }, width: number) =>
      (col.pickerEdits ? Math.max(width, LOOKUP_PICKER_MIN_WIDTH) : width);
    for (const col of cols) {
      if (col.width) continue; // Skip columns with explicit widths
      // `fitContent` columns (e.g. the row-actions column) size to their own
      // content via a `width:1%` + nowrap cell, not a char-count estimate —
      // estimating them from an absent string value pins them to the 80px
      // floor and clips inline buttons. Leave them out of the width map.
      if (col.fitContent) continue;
      // Every column but a masked one is sized from WHAT ITS CELLS DREW
      // (objectui#11682): a currency cell stores `200000` and draws
      // `200,000.00`, a progress cell stores `45` and draws a bar and `45%`, a
      // lookup stores an id and draws a name, a date stores an ISO string and
      // draws `Feb 3, 2027`. Sized from the stored value, the first two were
      // too narrow (the cell truncated) and the last two too wide (the sum
      // pushed the scrolling columns under the right-pinned actions column).
      // The drawn content is whatever the column's own `cell` renderer, or
      // this table's `formatCellValue`, put in the cell — read back below, so
      // no formatter is repeated here and no column key is needed to reach it.
      //
      // Where the page is laid out, the read is the width the widest drawn
      // cell (and the header) needs to render whole, padding included.
      const drawnPx = col.masked ? undefined : drawnSizes?.px?.[col.accessorKey];
      if (drawnPx !== undefined) {
        widths[col.accessorKey] = pickerFloor(col, Math.min(400, Math.max(80, drawnPx)));
        continue;
      }
      const headerLen = (col.header || '').length;
      let maxLen = headerLen;
      // A MASKED column never reads its values here (objectui#10657). Sized
      // from them, its width grew with the credential's length. Its cells draw
      // the producer's mask, which does not depend on the value, so the header
      // alone sizes it, with the same floor as every other column.
      //
      // Where nothing is laid out (no layout engine, or a table drawn inside a
      // hidden panel) the drawn TEXT is still there, and its length is the
      // estimate's input. Before the table has drawn at all (the first render
      // pass, which the layout effect re-sizes before paint, or a render with
      // no effects) the stored value is the only text there is.
      const drawnLen = col.masked ? undefined : drawnSizes?.chars[col.accessorKey];
      if (drawnLen !== undefined) {
        if (drawnLen > maxLen) maxLen = drawnLen;
      } else {
        // Sample up to 50 rows for content width estimation
        const sampleRows = col.masked ? [] : data.slice(0, 50);
        for (const row of sampleRows) {
          const val = columnValueOf(row, col);
          const len = val != null ? String(val).length : 0;
          if (len > maxLen) maxLen = len;
        }
      }
      // Estimate pixel width: ~8px per character + 48px padding, min 80, max 400
      widths[col.accessorKey] = pickerFloor(col, Math.min(400, Math.max(80, maxLen * 8 + 48)));
    }
    return widths;
  }, [rawColumns, data, drawnSizes, editable]);

  // State management
  const [searchQuery, setSearchQuery] = useState('');
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  // The sort state's second half. `SortDirection` is `@objectstack/spec`'s own
  // export, imported rather than re-declared: this module used to hand-write
  // `'asc' | 'desc' | null` under that exact export name, which is the planted-
  // premise class `check:spec-symbols` exists to stop (objectui#7265).
  //
  // `null` is the ONE divergence, and it lives HERE rather than in the name
  // because it is not a third direction — it is the absence of one, the
  // unsorted end of the client-side header cycle in `handleSort`. That is the
  // same "this half is empty" that `sortColumn` above already spells at its own
  // slot, which is why folding it into a type would have been the odd one out.
  // No `null` can reach the protocol's vocabulary: the sort comparator is past
  // the `!sortDirection` guard in `sortedData`, and `activeSort` emits a
  // `TableSortItem` only when both halves are set. The cycle that produces the
  // third state is pinned by the `leaves client-side sorting exactly as it was`
  // case in data-table-manual-sorting.test.tsx.
  const [sortDirection, setSortDirection] = useState<SortDirection | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<any>>(new Set());
  /** Anything selected ⇒ every row shows its checkbox (objectui#12423). */
  const selectionActive = selectedRowIds.size > 0;
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [columns, setColumns] = useState(initialColumns);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});

  // objectui#12708 — a chip column's floor: its widest drawn chip among the
  // rows on screen, measured once per data load (a new `data`, page or page
  // size) by the drawn-size read below, so a single-word chip value is never
  // cut to an ellipsis. Text columns have none and keep their width, so where
  // the table runs short of room they truncate and the chips stay whole. The
  // load is told apart by its PRIMITIVE inputs and the `data` prop, never by a
  // memoised value's identity (AGENTS.md #10).
  const [chipFloors, setChipFloors] = useState<Record<string, number>>({});
  const chipFloorLoadRef = useRef<readonly unknown[] | null>(null);
  /**
   * The width a column renders at: a user's resize, else the declared width,
   * else the estimate; a chip column's floor raises a numeric width, or stands
   * in for none. A width spelled as a CSS string is left as authored.
   */
  const resolvedColumnWidth = (col: TableColumn): string | number | undefined => {
    const base = columnWidths[col.accessorKey] || col.width || autoSizedWidths[col.accessorKey];
    const floor = col.chips === true ? chipFloors[col.accessorKey] : undefined;
    if (floor === undefined || (base !== undefined && typeof base !== 'number')) return base;
    return Math.max(base ?? 0, floor);
  };

  const longTextStyles = longTextColumnStyles(columns, longTextKeys, columnWidths, autoSizedWidths);

  // Sticky-left offsets for the leading pinned cells (checkbox, row number,
  // frozen data columns), measured from the REAL rendered header-cell widths.
  // The table's auto layout does not guarantee a column its declared width
  // (the leading column holds 40px through `LEADING_CELL_WIDTH` since
  // objectstack#35663; a frozen data column has no such floor). Hardcoded 40px offsets
  // then leave an uncovered strip between pinned cells where horizontally
  // scrolled content shows through (titanwind-ehr#418), so pin each cell at
  // the cumulative measured width of the cells before it instead.
  const headerRowRef = useRef<HTMLTableRowElement | null>(null);
  const [measuredStickyLefts, setMeasuredStickyLefts] = useState<number[] | null>(null);
  const stickyLeadingCount = frozenColumns > 0
    ? leadingCellCount + Math.min(frozenColumns, columns.length)
    : 0;

  useLayoutEffect(() => {
    const headerRow = headerRowRef.current;
    if (stickyLeadingCount === 0 || !headerRow) {
      setMeasuredStickyLefts(null);
      return;
    }
    const measure = () => {
      const cells = Array.from(headerRow.children).slice(0, stickyLeadingCount) as HTMLElement[];
      let acc = 0;
      const lefts = cells.map((cell) => {
        const left = acc;
        acc += cell.getBoundingClientRect().width;
        return left;
      });
      setMeasuredStickyLefts((prev) =>
        prev && prev.length === lefts.length && prev.every((v, i) => Math.abs(v - lefts[i]) < 0.5)
          ? prev
          : lefts
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // Header-cell widths ARE the column widths, and they change outside React
    // (column resize drag, density toggle, content growth), so re-measure on
    // any of the observed cells resizing.
    const observer = new ResizeObserver(measure);
    Array.from(headerRow.children)
      .slice(0, stickyLeadingCount)
      .forEach((cell) => observer.observe(cell));
    return () => observer.disconnect();
  }, [stickyLeadingCount, columns]);

  // Sticky-right offsets for the trailing pinned cells (objectui#11682), the
  // mirror of the lefts above. Every right-pinned column carries `end-0`, so
  // with two of them (an author's `pinned: 'right'` beside the auto-pinned
  // row-actions column) both stuck to the same edge and the outer one drew
  // over the inner one's content. Pin each at the cumulative measured width of
  // the pinned header cells AFTER it instead; the outermost stays at
  // `end-0`, so a table with one right-pinned column renders as before.
  const [measuredStickyRights, setMeasuredStickyRights] = useState<Record<string, number> | null>(null);
  useLayoutEffect(() => {
    const headerRow = headerRowRef.current;
    const leading = leadingCellCount;
    const pinned = columns
      .map((col, index) => ({ key: col.accessorKey, index, col }))
      .filter(({ col }) => isPinnedRightColumn(col));
    const cells = headerRow ? pinned.map(({ index }) => headerRow.children[leading + index] as HTMLElement | undefined) : [];
    if (pinned.length < 2 || cells.some((cell) => !cell)) {
      setMeasuredStickyRights(null);
      return;
    }
    const measure = () => {
      const rights: Record<string, number> = {};
      let acc = 0;
      for (let j = pinned.length - 1; j >= 0; j--) {
        rights[pinned[j].key] = acc;
        acc += (cells[j] as HTMLElement).getBoundingClientRect().width;
      }
      setMeasuredStickyRights((prev) => (sameNumberRecord(prev, rights) ? prev : rights));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    cells.forEach((cell) => observer.observe(cell as HTMLElement));
    return () => observer.disconnect();
  }, [leadingCellCount, columns]);
  const [draggedColumn, setDraggedColumn] = useState<number | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<number | null>(null);
  // Keyed by the record, like a pending edit (objectui#12310): a re-read that
  // reorders the page leaves the open editor on its record, so its commit
  // stages there, never on the row now at the editor's old position.
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  // Mirror of `editingCell` that is mutated synchronously, so the `startEdit`
  // re-entry guard can't be defeated by a stale closure. A lookup/select option
  // renders in a Portal; picking it fires the option's onChange (which stages
  // the value) and — because React synthetic events still bubble through the
  // component tree — the cell's onClick, re-invoking `startEdit` for the SAME
  // cell within one event. Reading `editingCell` state there can observe a stale
  // (pre-edit) value under batching/contention, so the guard misses and the
  // just-picked value is reset from empty `pendingChanges`. The ref always
  // reflects the latest edit target within the same tick, so re-entry is caught.
  const editingCellRef = useRef<EditingCell | null>(null);
  const [editValue, setEditValueState] = useState<any>('');
  // Mirror of `editValue` written synchronously, read by `saveEdit`
  // (objectui#12664). An injected widget can stage and the table commit inside
  // ONE event: the platform date picker parses its text on Enter (or on the
  // blur `flushInjectedEditor` causes) and stages the day, and the wrapper's
  // Enter / the click-outside listener then commits. `editValue` in that
  // event's closure is the value from before the stage, so committing it
  // staged the old value over the new one and the typed day was lost. Every
  // write goes through `setEditValue` below, so the ref is always the last
  // value written.
  const editValueRef = useRef<unknown>('');
  const setEditValue = (value: unknown) => {
    editValueRef.current = value;
    setEditValueState(value);
  };
  // objectstack#36023 — why the open edit's last commit was refused, and the
  // value it refused: the reason shows while the editor still holds that value.
  const [editRefusal, setEditRefusal] = useState<{ text: string; value: unknown } | null>(null);
  // Track pending changes for multi-cell editing, per record (objectui#12310):
  // record key -> { row, changes: { columnKey -> newValue } }
  const [pendingChanges, setPendingChanges] = useState<PendingChanges>(new Map());
  // What a running row save sent, per record key (objectui#12322).
  // Cell editing stays open during a save, and a commit on a cell in here is
  // always staged (see `stageCellChange`). Set when the save is pressed and
  // cleared when it settles; read only by event handlers, never by render.
  const inFlightRef = useRef<Map<PendingRowKey, Record<string, unknown>>>(new Map());

  // objectui#7188 — the row merged with its STAGED edits, handed to the host
  // editor as `pendingRow` next to the persisted `row`. Cached per row object
  // and rebuilt whenever `pendingChanges` is replaced (every stage / save /
  // cancel builds a new Map), so the merged record keeps its IDENTITY across
  // renders that stage nothing. That matters: `LookupField` keys its
  // `dependentFilter` / `popoverFilter` memos on the identity of the record it
  // is handed, and its recent-ids effect keys on `popoverFilter`, so a fresh
  // object per render would re-issue that query on every table re-render while
  // the picker is open (`useRecordQuery` itself is immune — it keys on a JSON
  // signature). `row` is identity-stable for the same reason; a row with
  // nothing staged is handed `row` itself.
  const pendingRows = useMemo(() => {
    const byRow = new WeakMap<object, any>();
    return {
      /** `row` merged with its staged edits — or `row` itself when it has none. */
      of(row: any, rowKey: PendingRowKey): any {
        const changes = pendingChanges.get(rowKey)?.changes;
        if (!changes || row === null || typeof row !== 'object') return row;
        const hit = byRow.get(row);
        if (hit !== undefined) return hit;
        const merged = { ...row, ...changes };
        byRow.set(row, merged);
        return merged;
      },
    };
  }, [pendingChanges]);
  // The cells the last refusal named, per record key, field → reason
  // (objectstack-ai/objectstack#27520): each is marked where it is drawn, and
  // its mark goes the moment the cell is edited again or its row saves.
  const [cellErrors, setCellErrors] = useState<Map<PendingRowKey, Record<string, string>>>(new Map());
  const clearCellError = (rowKey: PendingRowKey, columnKey: string) => {
    setCellErrors((prev) => {
      const cells = prev.get(rowKey);
      if (!cells || !(columnKey in cells)) return prev;
      const next = new Map(prev);
      const rest = { ...cells };
      delete rest[columnKey];
      if (Object.keys(rest).length > 0) next.set(rowKey, rest);
      else next.delete(rowKey);
      return next;
    });
  };
  const setRowCellErrors = (rowKey: PendingRowKey, cells: Record<string, string> | null) => {
    setCellErrors((prev) => {
      if (!cells && !prev.has(rowKey)) return prev;
      const next = new Map(prev);
      if (cells) next.set(rowKey, cells);
      else next.delete(rowKey);
      return next;
    });
  };
  // ── Per-cell autosave (objectstack#35685), the select-first model's save ──
  // A committed cell sends its record's update at once; nothing waits for a
  // save bar. A refused update keeps its edits pending, so the row's next
  // commit sends them again together with the new cell, as one update.
  //
  // The refusal of a row's last save: its lines, and whether it named a field
  // the list cannot edit (the record is where that change can be finished).
  const [rowRefusals, setRowRefusals] = useState<Map<PendingRowKey, { lines: string[]; needsRecord: boolean; notExecuted: boolean }>>(new Map());
  // Each cell's save state while it shows: in flight, or just saved.
  const [cellSaveStates, setCellSaveStates] = useState<Map<PendingRowKey, Record<string, 'saving' | 'saved'>>>(new Map());
  // objectstack#35689 — what the table's one live region says about the last
  // cell save. `seq` gives each saying a node of its own, so the same words
  // twice are said twice.
  const [saveAnnouncement, setSaveAnnouncement] = useState<{ seq: number; text: string }>({ seq: 0, text: '' });
  // The refused cell whose reason opens on its own as the refusal lands.
  const [failureNotice, setFailureNotice] = useState<{ rowKey: PendingRowKey; columnKey: string } | null>(null);
  // The rows a save updated in place since the rows last loaded, each as it
  // sorted and filtered before that save: a client-side sort or search keeps
  // reading these, so a saved row stays where it is until the next load.
  const [sortBasis, setSortBasis] = useState<Map<PendingRowKey, any>>(new Map());
  // The records whose save is running, those committed again meanwhile, and
  // those whose commit is waiting for the render that holds it.
  const runningSavesRef = useRef<Set<PendingRowKey>>(new Set());
  const saveAgainRef = useRef<Set<PendingRowKey>>(new Set());
  const autosaveDueRef = useRef<Set<PendingRowKey>>(new Set());
  /** Each running save, for a range write that covers its record (`saveRangeRows`). */
  const rowSavesRef = useRef<Map<PendingRowKey, Promise<void>>>(new Map());
  // objectstack#45404 — the range writes under way, by record: what each one
  // writes, from the paste on, and the last one asked for. `rangeEdits` is the
  // first as render reads it.
  const rangeHoldsRef = useRef<Map<PendingRowKey, Array<Record<string, unknown>>>>(new Map());
  const rangeSavesRef = useRef<Map<PendingRowKey, Promise<unknown>>>(new Map());
  /**
   * What a save that has ended may take from the pending edits: not a cell a
   * later range write holds, whose pending value was put there after that one.
   */
  const settledOf = (sent: ReadonlyMap<PendingRowKey, Record<string, unknown>>): Map<PendingRowKey, Record<string, unknown>> =>
    new Map(Array.from(sent, ([rowKey, changes]) => {
      const later = rangeHoldsRef.current.get(rowKey) ?? [];
      return [rowKey, Object.fromEntries(Object.entries(changes).filter(([columnKey]) => !later.some((held) => columnKey in held)))];
    }));
  const [rangeEdits, setRangeEdits] = useState<ReadonlyMap<PendingRowKey, Record<string, unknown>>>(new Map());
  /** Whether a save of the record is under way: a commit on it waits for that one. */
  const isRowSaving = (rowKey: PendingRowKey): boolean => runningSavesRef.current.has(rowKey) || rangeHoldsRef.current.has(rowKey);
  /** What the saves under way write into the record. */
  const sendingOf = (rowKey: PendingRowKey): Record<string, unknown> | undefined => {
    const held = rangeHoldsRef.current.get(rowKey);
    return held ? Object.assign({}, inFlightRef.current.get(rowKey), ...held) : inFlightRef.current.get(rowKey);
  };
  const [autosaveTick, setAutosaveTick] = useState(0);
  // What each running autosave sent, by record: `inFlightRef` as render reads it.
  const [sendingEdits, setSendingEdits] = useState<ReadonlyMap<PendingRowKey, Record<string, unknown>>>(new Map());
  // The commits that wait for the host's answer (`asksRef` as render reads it).
  const [askedEdits, setAskedEdits] = useState<ReadonlyMap<PendingRowKey, Record<string, unknown>>>(new Map());
  // objectstack#44855 — on a record page, its actions wait for a cell that is
  // under way (being saved, or waiting for the host's answer, which writes it
  // also once the list was left), and for one that is not: a refusal kept it,
  // or it waits for its row's running save (objectstack#45197). Leaving drops
  // those, so the page asks first and may drop them here.
  const beingSaved = underWayEdits(sendingEdits, rangeEdits);
  const underWay = underWayEdits(beingSaved, askedEdits);
  const atRest = editsAtRest(pendingChanges, underWay);
  const restingEdits = new Map(Array.from(pendingChanges).filter(([rowKey]) => !underWay.has(rowKey)));
  const dropRefusalsOf = (rowKeys: readonly PendingRowKey[]) => {
    setCellErrors((prev) => withoutKeys(prev, rowKeys));
    setRowRefusals((prev) => withoutKeys(prev, rowKeys));
    setFailureNotice((prev) => (prev && rowKeys.includes(prev.rowKey) ? null : prev));
  };
  /** Drop every kept edit of these rows, with what their refusals said. */
  const dropKeptRows = (rowKeys: readonly PendingRowKey[]) => {
    setPendingChanges((prev) => withoutKeys(prev, rowKeys));
    dropRefusalsOf(rowKeys);
  };
  // An edit at rest holds the page also while another one is being saved.
  useReportRecordChanges({
    unsaved: atRest,
    saving: !atRest && underWay.size > 0,
    discard: () => {
      // What a running save sent stays, and nothing follows it.
      for (const ask of Array.from(asksRef.current)) takeBackAsk(ask);
      saveAgainRef.current.clear();
      setPendingChanges((prev) => keepUnderWay(prev, beingSaved));
      dropRefusalsOf(Array.from(pendingChanges.keys()));
    },
  });
  // objectstack#45197 — a kept edit goes with its record.
  useKeptEditsOfGoneRecords({
    kept: restingEdits,
    rows: data,
    keyOf: pendingRowKeyOf,
    isRecordGone: cellSelection?.isRecordGone,
    drop: dropKeptRows,
  });
  // objectstack#44385 — the list around the table hears which records have an
  // edit under way: from the editor's opening until its save has settled, the
  // host's question and its conflict dialog included.
  const rowEdits = useContext(OpenRowEditsContext);
  const editHoldsRef = useRef<Set<() => void>>(new Set());
  const saveHoldsRef = useRef<Map<PendingRowKey, () => void>>(new Map());
  const tableGoneRef = useRef(false);
  const keepWaitingCommitsRef = useRef<() => void>(() => {});
  /** Count a record as being edited; call the answer when that is over. */
  const holdRowEdit = (rowKey: PendingRowKey): (() => void) => {
    if (!rowEdits || tableGoneRef.current || rowKey === null || typeof rowKey === 'object') return () => {};
    const close = rowEdits.open(String(rowKey));
    const release = () => {
      if (editHoldsRef.current.delete(release)) close();
    };
    editHoldsRef.current.add(release);
    return release;
  };
  const endSaveHold = (rowKey: PendingRowKey) => {
    const release = saveHoldsRef.current.get(rowKey);
    saveHoldsRef.current.delete(rowKey);
    release?.();
  };
  useEffect(() => {
    const holds = editHoldsRef.current;
    tableGoneRef.current = false;
    return () => {
      tableGoneRef.current = true;
      keepWaitingCommitsRef.current();
      for (const release of Array.from(holds)) release();
    };
  }, []);
  const savedTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  // A commit the host confirmed is written by the newest `commitCellValue`,
  // and its answer re-renders so focus goes back to the selected cell.
  const commitCellValueRef = useRef<(row: any, columnKey: string, value: unknown, confirmedOn?: any) => void>(() => {});
  const [, bumpConfirmSettled] = React.useReducer((n: number) => n + 1, 0);
  // The commits the host still asks about, one per cell at most.
  const asksRef = useRef<Set<AskedCommit>>(new Set());
  const askOn = (rowKey: PendingRowKey, columnKey: string): AskedCommit | undefined =>
    Array.from(asksRef.current).find((ask) => ask.rowKey === rowKey && ask.columnKey === columnKey);
  useEffect(() => () => {
    for (const timer of savedTimersRef.current) clearTimeout(timer);
    savedTimersRef.current.clear();
  }, []);
  // Column header context menu state
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; columnKey: string } | null>(null);
  // Where focus goes when the column menu closes on Esc or a chosen entry:
  // the header (or the caret) it was opened from, never the invisible anchor.
  const columnMenuReturnFocusRef = useRef<HTMLElement | null>(null);
  // Set when the column menu closes because the pointer went elsewhere: focus
  // then stays where that press put it.
  const columnMenuClosedOutsideRef = useRef(false);
  // Opened from the keyboard: the menu's first entry takes focus, so the
  // arrows and Enter work at once.
  const columnMenuByKeyboardRef = useRef(false);
  const columnMenuContentRef = useRef<HTMLDivElement | null>(null);
  // A chosen entry that opens something of the host's: run once the menu has
  // closed and focus is back on the header, so what opens takes focus from
  // there and can hand it back.
  const afterColumnMenuRef = useRef<(() => void) | undefined>(undefined);
  // objectstack#28434 — the row context menu: which row it is open on, where,
  // and the element focus goes back to when it closes (the focused cell for
  // the keyboard, the cell under the pointer for a right-click).
  const [rowContextMenu, setRowContextMenu] = useState<{ row: any; selected: boolean; column?: string; x: number; y: number } | null>(null);
  const rowContextMenuReturnFocusRef = useRef<HTMLElement | null>(null);
  // The last pointer that pressed a row: a touch long-press raises
  // `contextmenu` too, and touch keeps the row's "⋮" instead.
  const rowPointerTypeRef = useRef<string>('');
  /** objectstack#35684 — a touch press opens the record and never selects or edits a cell. */
  const isTouchPress = (e: React.MouseEvent) =>
    ((e.nativeEvent as PointerEvent).pointerType || rowPointerTypeRef.current) === 'touch';
  // When the keyboard last opened the menu: the browser may raise its own
  // `contextmenu` for the same key press right after.
  const rowContextMenuKeyboardAtRef = useRef(Number.NEGATIVE_INFINITY);
  // Set when the menu closes because the pointer went elsewhere: focus then
  // stays where that press put it instead of jumping back to the row.
  const rowContextMenuClosedOutsideRef = useRef(false);
  // objectstack#36289 — while the menu is open or closing, what a cell item
  // chose waits here and runs once focus has gone back: a note it puts on the
  // cell would otherwise be dismissed by that very focus move.
  const rowContextMenuShownRef = useRef(false);
  const afterRowContextMenuRef = useRef<Array<() => void>>([]);
  const whenRowContextMenuClosed = (run: () => void) => {
    if (rowContextMenuShownRef.current) afterRowContextMenuRef.current.push(run);
    else run();
  };
  // The built-in row menu's verdicts are asked at open time, so the open
  // decision and the items it opens read one answer (see `rowContextMenuItems`).
  const rowMenuScope = usePredicateScope();
  const rowMenuMayInvoke = useCapabilityGate();
  
  // Refs for column resizing
  const resizingColumn = useRef<string | null>(null);
  const startX = useRef<number>(0);
  const startWidth = useRef<number>(0);
  /** Which way a drag widens the column: right (1), or left (-1) in a right-to-left table. */
  const resizeSign = useRef<1 | -1>(1);
  /**
   * Final width produced by the in-flight drag, so `handleResizeEnd` can report
   * it once. It has to be a ref, not state: the document-level listeners are one
   * render's closures and cannot observe a later `columnWidths` update.
   */
  const lastResizeWidth = useRef<number | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  // When an edit ends via Enter (already saved) or Escape (cancelled), the
  // input also blurs. This flag tells the blur handler not to save again so we
  // don't double-commit (Enter) or resurrect a cancelled value (Escape).
  const skipBlurSaveRef = useRef(false);
  // DOM node of a host-injected widget editor (rendered via `renderCellEditor`),
  // captured while it's mounted, so the document-level pointerdown listener
  // below can tell "inside this editor" from "outside" and exit edit mode.
  // Null ⇒ no injected editor is active (a built-in editor, or nothing, is
  // showing).
  //
  // This used to justify itself with "the injected widgets (text, number, date,
  // lookup, …) have no such handler". That claim is no longer true and is no
  // longer the reason (`64d937c53`). `onBlur` is a DECLARED DOM pass-through
  // key — named in `FieldWidgetDomProps` (`@object-ui/fields`), named in
  // `SDUI_DOM_PASS_THROUGH_KEYS` (`@object-ui/core`), forwarded by
  // `toDomProps` — and every widget reachable as an inline editor spreads that
  // whitelist onto a real control (26 of the 27 components in `EDIT_WIDGETS`
  // call `toDomProps` directly; `UserField` delegates its whole props object to
  // `LookupField`, which does). The five widgets that own a blur handler now
  // COMPOSE the host's rather than overriding it (objectui#6780, #6802).
  //
  // The listener is still needed, for a different reason: NOTHING EVER HANDS
  // THE WIDGET ONE. The wrapper below carries `onKeyDown` alone, and the
  // context object `renderCellEditor` receives — `{ column, row, pendingRow,
  // value, stage, commit, cancel }` — has no DOM-props slot to put an `onBlur` in.
  //
  // ⚠️ The second half of that reason is GONE (objectui#6909). The in-repo
  // factory behind the seam, `@object-ui/fields`' `FieldEditWidget`, used to
  // forward `autoFocus` and nothing else out of the DOM block, so a host
  // handler could not have reached the control even if one were passed. It now
  // hands the widget its whole `toDomProps` set, so a passed `onBlur` WOULD
  // arrive. What keeps this listener load-bearing is the FIRST half alone: the
  // seam still has nowhere to put one. Widening that context object is a
  // `DataTableSchema` contract change, not something to infer from here.
  //
  // Note also what the listener is NOT load-bearing for. Its job is exiting
  // EDIT MODE, not rescuing the value: most injected widgets stage on every
  // change (the host wires the widget's `onChange` to `stageEdit` below), so a
  // typed value is already in `pendingChanges` before any exit event — measured
  // in a real browser on the text, date and number editors for `64d937c53`.
  // Retiring this listener would strand cells in edit mode; it would not drop
  // edits. The one exception is a widget that reads its input on blur (the
  // platform date picker, objectui#12664): the listener blurs the focused
  // control before it commits (`flushInjectedEditor`), and that blur is what
  // stages such a widget's value.
  const injectedEditorElRef = useRef<HTMLDivElement | null>(null);
  // Snapshot of the active cell's pending value when editing began, so Escape /
  // cancel can revert this session's changes. Injected widgets stage on every
  // change (unlike built-ins, which only commit on blur/Enter), so without this
  // an Escape would leave the half-typed value staged. `had` distinguishes "no
  // pending change existed" from "the pending value was undefined".
  const editRevertRef = useRef<KeptEdit | null>(null);

  // Update columns when schema changes.
  //
  // Re-seed only on a real change: `initialColumns` is a fresh array whenever
  // its memo recomputes, and every consumer that derives columns per render
  // hands us one. Writing state for a value-identical list re-renders the whole
  // table for nothing, and — when the churn originates inside this component —
  // schedules the render that regenerates the churn (objectui#4618).
  useEffect(() => {
    setColumns((prev) => (columnsAreEquivalent(prev, initialColumns) ? prev : initialColumns));
  }, [initialColumns]);

  // Clear the internal checkbox selection when the host bumps selectionResetKey.
  // Row selection is otherwise table-internal state a host can't reach; this lets
  // e.g. a grid reset the checkboxes after a bulk action. On mount the selection
  // is already empty, so the initial run is a no-op.
  useEffect(() => {
    if (selectionResetKey === undefined) return;
    setSelectedRowIds(new Set());
  }, [selectionResetKey]);

  // Filtering — client-side, over the rows this table was handed.
  //
  // Under `manualSearch` there is nothing to do: `data` is already the server's
  // answer to the term, computed over the whole collection rather than this
  // window. Re-filtering it here would search the CURRENT PAGE — the defect
  // objectui#3118 reports, where "2 results" is true of fifty rows and says
  // nothing about the 3075 that never participated. Note this is the *only*
  // filter path, so leaving both active would not even be redundant: the client
  // pass would narrow the server's answer to whichever of its rows happen to
  // contain the term as rendered text.
  // objectstack#35685 — a row a save updated in place is sorted and searched
  // as it was before that save, until the rows load again (`sortBasis`).
  const sortRowOf = (row: any): any => (sortBasis.size > 0 ? sortBasis.get(pendingRowKeyOf(row)) ?? row : row);
  // A load is any held row that changed without a save of ours updating it:
  // the basis then has nothing left to stand for.
  const lastHeldRowsRef = useRef<Map<PendingRowKey, any> | null>(null);
  useEffect(() => {
    const held = new Map<PendingRowKey, any>();
    for (const row of data) held.set(pendingRowKeyOf(row), row);
    const before = lastHeldRowsRef.current;
    lastHeldRowsRef.current = held;
    if (sortBasis.size === 0 || before === null) return;
    const loaded = held.size !== before.size
      || Array.from(held).some(([key, row]) => before.get(key) !== row && !sortBasis.has(key));
    if (loaded) setSortBasis(new Map());
  }, [data]);
  useEffect(() => {
    setSortBasis((prev) => (prev.size === 0 ? prev : new Map()));
  }, [sortColumn, sortDirection, searchQuery]);

  const filteredData = useMemo(() => {
    if (manualSearch) return data;
    if (!searchQuery) return data;

    // A MASKED column is left out of the predicate (objectui#10657). A
    // substring match on it answers "does the credential contain this?", which
    // recovers the value one character at a time while its cell draws a mask.
    const searchedColumns = columns.filter((col) => !isMaskedColumnKey(rawColumns, col.accessorKey));
    return data.filter((row) =>
      searchedColumns.some((col) => {
        const value: any = columnValueOf(sortRowOf(row), col);
        return value?.toString().toLowerCase().includes(searchQuery.toLowerCase());
      })
    );
  }, [data, searchQuery, columns, rawColumns, manualSearch, sortBasis]);

  // Sorting — client-side, over the rows this table was handed.
  //
  // Under `manualSorting` there is nothing to do: `data` arrived in the order
  // the server produced, for the whole collection rather than this window.
  // Re-sorting it here would order the CURRENT PAGE — the defect objectui#3106
  // reports, where "sorted by this column" is true of fifty rows and false of
  // the list they came from.
  //
  // Sort keys go through `getSortValue` so a relational column orders by the
  // label its cell shows, not by the `$expand`-ed record object (objectui#3096).
  // The old `aValue < bValue` was always false for two objects, so a lookup
  // column's comparator collapsed to the constant `1` and the sort produced an
  // order unrelated to anything on screen.
  //
  // Decorate → sort → undecorate: the key is resolved ONCE per row rather than
  // on every one of the O(n log n) comparisons.
  const sortedFlatData = useMemo(() => {
    if (manualSorting) return filteredData;
    if (!sortColumn || !sortDirection) return filteredData;
    // A MASKED column orders nothing (objectui#10657), including a sort set
    // before its producer stamped the flag. Rows ordered by a credential tell
    // the reader how it compares with every other row's.
    if (isMaskedColumnKey(rawColumns, sortColumn)) return filteredData;

    const keyed = filteredData.map((row) => ({ row, key: getSortValue(sortRowOf(row)[sortColumn]) }));
    // objectstack#43735 — a column that lists its options sorts in their order,
    // as the server sorts it, not in the order of the stored codes.
    const ranks = optionRanksOf(rawColumns.find((col) => col?.accessorKey === sortColumn)?.options);
    // Array#sort is stable, so rows with equal keys keep their incoming order.
    keyed.sort((a, b) => {
      if (ranks) return compareByOptionOrder(a.key, b.key, ranks, sortDirection);
      const comparison = compareSortValues(a.key, b.key);
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return keyed.map((entry) => entry.row);
  }, [filteredData, sortColumn, sortDirection, manualSorting, rawColumns, sortBasis]);

  // objectui#12620 — a grouped table keeps every row in its own band. The
  // sorted rows are partitioned back into their groups, in group order; the
  // partition is stable, so each group's rows keep the sort's order.
  // `groupLayout` says where each group's rows sit in `sortedData`.
  const groupedOrder = useMemo((): { rows: any[]; layout: { group: RowGroup; start: number; length: number }[] } | null => {
    if (!rowGroups) return null;
    const groupOf = new Map<any, number>();
    rowGroups.forEach((group, at) => {
      group.rows.forEach((row) => { if (!groupOf.has(row)) groupOf.set(row, at); });
    });
    const buckets: any[][] = rowGroups.map(() => []);
    for (const row of sortedFlatData) {
      const at = groupOf.get(row);
      if (at !== undefined) buckets[at].push(row);
    }
    const rows: any[] = [];
    const layout = rowGroups.map((group, at) => {
      const start = rows.length;
      rows.push(...buckets[at]);
      return { group, start, length: buckets[at].length };
    });
    return { rows, layout };
  }, [rowGroups, sortedFlatData]);
  const sortedData = groupedOrder ? groupedOrder.rows : sortedFlatData;
  const groupLayout = groupedOrder?.layout ?? null;

  // Pagination. Under manual (server-side) pagination the parent controls the
  // page and supplies the grand total via `rowCount`; `data` already IS the
  // current page, so we never slice it locally. Otherwise we paginate the
  // in-memory rows client-side (legacy behavior).
  const effectivePage = manualPagination
    ? Math.max(1, controlledPage ?? 1)
    : currentPage;
  const totalPages = manualPagination
    ? Math.max(1, Math.ceil((rowCount ?? sortedData.length) / pageSize))
    : Math.ceil(sortedData.length / pageSize);
  // A grouped table is never paged here: its pages are the host's (objectui#12620).
  const paginatedData = (pagination && !manualPagination && !groupLayout)
    ? sortedData.slice((currentPage - 1) * pageSize, currentPage * pageSize)
    : sortedData;

  // objectui#12310 — where each record sits in the rows this table holds NOW,
  // by the key its pending edit is kept under. Every reader of a pending edit
  // resolves it through here at the moment it reads, so an edit is drawn,
  // saved and reported against its own record whatever order a re-read put
  // the rows in. A record the held rows do not include (a re-read dropped it,
  // or it sits on another server page) has no entry: its edit stays pending
  // and is handed over with the row it was staged against.
  const sortedIndexByKey = useMemo(() => {
    const index = new Map<PendingRowKey, number>();
    sortedData.forEach((row, at) => {
      const key = pendingRowKeyOf(row);
      if (!index.has(key)) index.set(key, at);
    });
    return index;
  }, [sortedData]);
  /** The row this table holds now for a record key, or `undefined`. */
  const heldRowOf = (rowKey: PendingRowKey): any => {
    const at = sortedIndexByKey.get(rowKey);
    return at === undefined ? undefined : sortedData[at];
  };
  // objectstack#44385 — an open editor counts for as long as the table holds
  // its record: a read that drops the row takes the editor off the screen.
  const editingRowKey = editingCell !== null && sortedIndexByKey.has(editingCell.rowKey) ? editingCell.rowKey : undefined;
  useEffect(
    () => (editingRowKey === undefined ? undefined : holdRowEdit(editingRowKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hold follows the record being edited alone
    [editingRowKey, rowEdits],
  );
  /**
   * The `rowIndex` the published callbacks receive for a record key, computed
   * when they are called: the row's global index, as before, while the table
   * holds it, and `-1` while it does not — no position in these rows is that
   * record's, so none is handed over as if it were.
   */
  const rowIndexOf = (rowKey: PendingRowKey): number => {
    const at = sortedIndexByKey.get(rowKey);
    if (at === undefined) return -1;
    return manualPagination ? (effectivePage - 1) * pageSize + at : at;
  };

  // Route page / page-size changes to the parent under manual pagination,
  // otherwise drive the internal state.
  const goToPage = (p: number) => {
    const clamped = Math.min(totalPages, Math.max(1, p));
    if (manualPagination) onPageChange?.(clamped);
    else setCurrentPage(clamped);
  };
  const changePageSize = (size: number) => {
    setPageSize(size);
    if (manualPagination) {
      onPageSizeChange?.(size);
      onPageChange?.(1);
    } else {
      setCurrentPage(1);
    }
  };

  // Rows-per-page choices: caller-supplied options (e.g. view metadata's
  // pagination.pageSizeOptions) or the built-in fallback. The active pageSize
  // is always merged in and the list de-duplicated + sorted so the selector can
  // display the current value even when it is not one of the configured steps.
  const pageSizeChoices = React.useMemo(() => {
    const base = pageSizeOptions && pageSizeOptions.length > 0
      ? pageSizeOptions
      : [5, 10, 20, 50, 100];
    return Array.from(new Set([...base, pageSize]))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
  }, [pageSizeOptions, pageSize]);

  /**
   * Generates a unique identifier for each row to maintain stable selection state
   * across pagination and sorting operations.
   * 
   * @param {any} row - The data row object
   * @param {number} index - The row's index in the dataset
   * @returns {string | number} Unique row identifier (uses 'id' field if available, falls back to index)
   */
  const getRowId = (row: any, index: number) => {
    // Try to use 'id' field, fall back to index
    return row.id !== undefined ? row.id : `row-${index}`;
  };

  // The sort the headers display and cycle.
  //
  // Under `manualSorting` this is the caller's prop and nothing else — the two
  // `useState`s below are not read, not written, and not mirrored. Keeping a
  // private copy in sync with a controlled prop is precisely how objectui#3106
  // happened: the table held the user's sort somewhere the layer that fetches
  // the rows could not see it.
  const activeSort: TableSortItem[] = manualSorting
    ? (controlledSort ?? [])
    : (sortColumn && sortDirection ? [{ field: sortColumn, order: sortDirection }] : []);

  // A manual-sorting table with nowhere to report a click renders inert headers
  // rather than clickable ones that do nothing — a dead affordance is the same
  // class of lie as a sort that only covers the current page.
  const sortingEnabled = sortable && (!manualSorting || !!onSortChange);

  // Does this column's header sort? One answer for its cursor, its click and
  // its indicator. A MASKED column's header is inert in both modes
  // (objectui#10657): a client sort orders the rows by the credential, and a
  // manual one asks the host to, so the order says how it compares with every
  // other row's. Disabled rather than refused on click, for the reason
  // `sortingEnabled` gives: a header that looks sortable and does nothing is a
  // dead affordance.
  const isColumnSortable = (col: TableColumn) =>
    sortingEnabled && col.sortable !== false && !isMaskedColumnKey(rawColumns, col.accessorKey);

  // The term the search box displays.
  //
  // Under `manualSearch` this is the caller's prop and nothing else — the
  // `searchQuery` state is not read, not written, and not mirrored, for the
  // same reason `activeSort` keeps no copy: a private term beside a controlled
  // one is a term the layer that fetches the rows cannot see (objectui#3118).
  const activeSearch = manualSearch ? (controlledSearch ?? '') : searchQuery;

  // A manual-search table with nowhere to report the term renders NO search box
  // rather than one that filters the page it can see. There is no honest local
  // fallback here — the rows to search are on the server — so the box is
  // withheld entirely, which is also the shape ListView already relies on when
  // it passes `showSearch: false` and searches from its own toolbar.
  const searchEnabled = searchable && (!manualSearch || !!onSearchChange);

  /**
   * Apply a new search term — the single write path, so the controlled and
   * local modes cannot diverge about where the term lands.
   *
   * Page reset: in client mode the table owns its page and snaps it to 1, since
   * a narrower result set makes the old page index meaningless. Under
   * `manualSearch` the host owns both the page and the refetch, and resets there
   * (the term and the page have to reach the server in the same request; a reset
   * issued from here would be a second, racing one).
   */
  const applySearch = (value: string) => {
    if (manualSearch) {
      onSearchChange?.(value);
      return;
    }
    setSearchQuery(value);
    setCurrentPage(1);
  };

  /**
   * Sort by one column in a given direction — the single write path, so the
   * column-header cycle and the header context menu cannot diverge about where
   * a sort goes. The menu used to call `setSortColumn`/`setSortDirection`
   * directly, which under `manualSorting` would have written to state nothing
   * reads: a menu item that highlights, closes, and changes nothing.
   */
  const applySort = (columnKey: string, order: SortDirection) => {
    // A MASKED column is never sorted by, whichever control asked
    // (objectui#10657; see `isColumnSortable`).
    if (isMaskedColumnKey(rawColumns, columnKey)) return;
    if (manualSorting) {
      onSortChange?.([{ field: columnKey, order }]);
      return;
    }
    setSortColumn(columnKey);
    setSortDirection(order);
  };

  // Handlers
  const handleSort = (columnKey: string) => {
    if (!sortingEnabled || isMaskedColumnKey(rawColumns, columnKey)) return;

    if (manualSorting) {
      // Two states, not three. A header click REPLACES the order — the column
      // under the cursor becomes the one the list is sorted by — and it never
      // produces "no sort": across a server-paged collection that is an
      // arbitrary order per page (objectstack#4363), so it is not a state a
      // header should be able to ask for. Clearing a sort belongs to the host's
      // sort builder, which can also restore the view's configured default.
      const current = activeSort.find((s) => s.field === columnKey);
      applySort(columnKey, current?.order === 'asc' ? 'desc' : 'asc');
      return;
    }

    if (sortColumn === columnKey) {
      if (sortDirection === 'asc') {
        setSortDirection('desc');
      } else if (sortDirection === 'desc') {
        setSortDirection(null);
        setSortColumn(null);
      }
    } else {
      setSortColumn(columnKey);
      setSortDirection('asc');
    }
  };

  // Column header context menu handler
  const handleColumnContextMenu = (e: React.MouseEvent, columnKey: string) => {
    e.preventDefault();
    columnMenuReturnFocusRef.current = e.currentTarget as HTMLElement;
    columnMenuByKeyboardRef.current = false;
    setContextMenu({ x: e.clientX, y: e.clientY, columnKey });
  };

  // objectstack#35876 — under `GridHeaderMenu` every header opens the column
  // menu below itself (a click, or Enter / Space / ArrowDown while it has
  // focus) and never sorts; the sort is the entry chosen in the menu, which
  // offers sort entries only where `isColumnSortable` does. A click on the
  // header whose menu is open shuts it.
  const headerMenuOn = (_col: TableColumn) => headerOpensMenu;
  const headerText = (col: TableColumn) => fieldAuthoring?.columnLabels?.[col.accessorKey] ?? col.header;
  const sortReasonId = React.useId();
  const openHeaderMenu = (header: HTMLElement, columnKey: string, byKeyboard: boolean) => {
    columnMenuReturnFocusRef.current = header;
    columnMenuByKeyboardRef.current = byKeyboard;
    const x = startEdgeX(header);
    const y = header.getBoundingClientRect().bottom;
    setContextMenu((open) =>
      !byKeyboard && open?.columnKey === columnKey ? null : { x, y, columnKey },
    );
  };
  // A menu opened from the keyboard starts on its first entry. Radix moves
  // focus into a keyboard-opened menu only when it saw the key itself, and
  // this one mounts after the header's keydown; so the first entry is focused
  // once the content is in the document, after Radix's own mount focus.
  useEffect(() => {
    if (!contextMenu || !columnMenuByKeyboardRef.current) return;
    const frame = requestAnimationFrame(() => {
      columnMenuContentRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [contextMenu]);

  // The column the open context menu belongs to (objectui#10727). The menu
  // holds only a key, so it is resolved from `columns`, the list the header
  // row renders: `isColumnSortable` then reads the very object the header's
  // cursor, click and indicator read, and the menu cannot offer a sort the
  // header refuses. `rawColumns` can carry a different `sortable` for the one
  // commit after the producer hands new columns, before `columns` re-seeds.
  // A key that names no rendered column resolves to nothing, and nothing
  // offers no sort.
  const contextMenuColumn = contextMenu
    ? columns.find((col) => col.accessorKey === contextMenu.columnKey)
    : undefined;

  // The host's filter on this column (objectstack#43834), where it offers one.
  const filterByColumn = contextMenu ? schema.onColumnFilter?.(contextMenu.columnKey) : undefined;

  /**
   * Moves a column one place in the order the table draws (objectstack#45521),
   * reported as a dragged column is.
   */
  const moveColumn = (columnKey: string, by: -1 | 1) => {
    const from = columns.findIndex((col) => col.accessorKey === columnKey);
    if (from < 0 || !columns[from + by]) return;
    reorderColumns(from, from + by);
  };
  // 「Left」 is where the reader's left is: the next column in a right-to-left page.
  const menuLeft = contextMenu && isRightToLeft(document.documentElement) ? 1 : -1;
  const menuRight = menuLeft === 1 ? -1 : 1;
  const contextMenuIndex = contextMenuColumn ? columns.indexOf(contextMenuColumn) : -1;
  // Offered where the header may be dragged, and on a list page, whose header
  // opens this menu instead. A host that takes the header click shows the order
  // it stores, so it offers a move only where it stores one. Never past a column the table adds (its row menu),
  // nor in or out of the pinned ones, which the host draws at their own end.
  const pinnedTo = (col: TableColumn | undefined) => (col as { pinned?: string } | undefined)?.pinned ?? '';
  const columnMovesBy = (by: -1 | 1) => {
    const beside = contextMenuIndex >= 0 ? columns[contextMenuIndex + by] : undefined;
    return (reorderEnabled || (headerOpensMenu && !columnMenuLabel)) && !!beside && !beside.accessorKey.startsWith('_') && pinnedTo(beside) === pinnedTo(contextMenuColumn);
  };
  const fieldEntry = contextMenu && fieldAuthoring?.columnMenuEntry?.offers(contextMenu.columnKey) ? fieldAuthoring.columnMenuEntry : undefined;

  const hideColumn = (columnKey: string) => {
    // The header the menu came from is about to go: focus returns to the
    // header beside it (the next one, else the previous), when that one is a
    // tab stop.
    const from = columnMenuReturnFocusRef.current?.closest('th');
    if (from && from.getAttribute('data-column-key') === columnKey) {
      const beside = [from.nextElementSibling, from.previousElementSibling].find(
        (el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute('data-column-key') && el.tabIndex >= 0,
      );
      columnMenuReturnFocusRef.current = beside ?? null;
    }
    setColumns(prev => prev.filter(c => c.accessorKey !== columnKey));
    setContextMenu(null);
    // objectstack#35955 — a host that keeps the columns shown owns the choice
    // (the list holds it in its draft, as the hide-fields eye does).
    schema.onColumnHide?.(columnKey);
  };

  const handleSelectAll = (checked: boolean) => {
    const newSelected = new Set<any>();
    if (checked) {
      paginatedData.forEach((row, idx) => {
        const globalIndex = (effectivePage - 1) * pageSize + idx;
        const rowId = getRowId(row, globalIndex);
        newSelected.add(rowId);
      });
    }
    setSelectedRowIds(newSelected);
    
    // Call callback if provided
    if (schema.onSelectionChange) {
      const selectedData = sortedData.filter((row, idx) => {
        const rowId = getRowId(row, idx);
        return newSelected.has(rowId);
      });
      schema.onSelectionChange(selectedData);
    }
  };

  // objectstack#35554 — Shift extends a selection over a range: the row the
  // last plain toggle landed on is the anchor, and a Shift toggle sets every
  // row between it and the clicked one (inclusive) to the clicked row's new
  // state. Rows are counted in the order this table draws them
  // (`paginatedData`). The leading cell records the Shift key on the way in
  // (`shiftSelectRef`), because the checkbox's own change event carries no
  // modifier.
  const selectionAnchorRef = React.useRef<number | null>(null);
  const shiftSelectRef = React.useRef(false);
  const handleSelectRow = (rowId: any, checked: boolean, rowIndex?: number) => {
    const extend = shiftSelectRef.current;
    shiftSelectRef.current = false;
    // Single mode replaces the previous selection instead of accumulating —
    // the spec's 'single' must never hold two rows (#2941).
    const newSelected = new Set(selectionMode === 'single' ? [] : selectedRowIds);
    const anchor = selectionAnchorRef.current;
    if (
      extend
      && selectionMode === 'multiple'
      && rowIndex !== undefined
      && anchor !== null
      && anchor !== rowIndex
      && anchor < paginatedData.length
    ) {
      const from = Math.min(anchor, rowIndex);
      const to = Math.max(anchor, rowIndex);
      for (let i = from; i <= to; i += 1) {
        const id = getRowId(paginatedData[i], (effectivePage - 1) * pageSize + i);
        if (checked) newSelected.add(id);
        else newSelected.delete(id);
      }
    } else if (checked) {
      newSelected.add(rowId);
    } else {
      newSelected.delete(rowId);
    }
    if (rowIndex !== undefined) selectionAnchorRef.current = rowIndex;
    setSelectedRowIds(newSelected);
    
    // Call callback if provided
    if (schema.onSelectionChange) {
      const selectedData = sortedData.filter((row, idx) => {
        const id = getRowId(row, idx);
        return newSelected.has(id);
      });
      schema.onSelectionChange(selectedData);
    }
  };

  const handleExport = () => {
    // A MASKED column is OMITTED from the export (objectui#10583), header and
    // all: its cells draw a mask, so the file must not carry the raw value.
    // Omitted rather than blanked — a column of empty strings would assert
    // the records hold nothing, and a re-import of it would write that.
    const exportColumns = columns.filter((col) => !col.masked);
    const csvContent = [
      exportColumns.map(col => col.header).join(','),
      ...sortedData.map(row =>
        exportColumns.map(col => JSON.stringify(columnValueOf(row, col) || '')).join(',')
      )
    ].join('\n');

    const blob = csvBlob(csvContent);
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'table-export.csv';
    a.click();
    window.URL.revokeObjectURL(url);
  };

  /**
   * The indicator for one column, read from {@link activeSort}.
   *
   * Every participating key is marked, not just the first: a multi-key sort
   * arrives from the host's sort builder, and showing only its primary column
   * would say "sorted by Status" about a list actually ordered by Status then
   * Rank. The rank badge appears only when there is more than one key, so the
   * ordinary single-column case renders exactly as it always has.
   */
  const getSortIcon = (columnKey: string) => {
    const index = activeSort.findIndex((s) => s.field === columnKey);
    if (index === -1) {
      return <ChevronsUpDown className="h-3 w-3 ms-0.5 opacity-0 group-hover:opacity-50 transition-opacity" />;
    }
    const Arrow = activeSort[index].order === 'asc' ? ChevronUp : ChevronDown;
    return (
      <span className="inline-flex items-center shrink-0">
        <Arrow className="h-3 w-3 ms-0.5 text-primary" />
        {activeSort.length > 1 && (
          <span className="text-xs font-medium text-primary tabular-nums leading-none">
            {index + 1}
          </span>
        )}
      </span>
    );
  };

  // Column resizing handlers
  const handleResizeStart = (e: React.MouseEvent, columnKey: string) => {
    if (!resizableColumns) return;
    e.preventDefault();
    e.stopPropagation();
    
    resizingColumn.current = columnKey;
    startX.current = e.clientX;
    lastResizeWidth.current = null;
    
    const headerCell = (e.target as HTMLElement).closest('th');
    if (headerCell) {
      startWidth.current = headerCell.offsetWidth;
      resizeSign.current = isRightToLeft(headerCell) ? -1 : 1;
    }
    
    document.addEventListener('mousemove', handleResizeMove);
    document.addEventListener('mouseup', handleResizeEnd);
  };

  const handleResizeMove = (e: MouseEvent) => {
    if (!resizingColumn.current) return;
    
    const diff = (e.clientX - startX.current) * resizeSign.current;
    const newWidth = Math.max(50, startWidth.current + diff); // Min width 50px
    
    setColumnWidths(prev => ({
      ...prev,
      [resizingColumn.current!]: newWidth
    }));
    lastResizeWidth.current = newWidth;
  };

  const handleResizeEnd = () => {
    const resizedColumn = resizingColumn.current;
    const finalWidth = lastResizeWidth.current;
    resizingColumn.current = null;
    lastResizeWidth.current = null;
    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);
    // objectui#6175: report the SETTLED width, once, at mouseup — never per
    // mousemove. `onColumnResize` was declared here and invoked nowhere, which
    // is why ObjectGrid's `saveColumnState` never ran and column widths never
    // persisted. The host turns this into a real write (localStorage plus
    // `onColumnStateChange` -> the host's own store; the console keeps it on
    // the user's own list state), so a per-move callback would be a write
    // storm.
    if (resizedColumn && finalWidth != null) {
      schema.onColumnResize?.(resizedColumn, finalWidth);
    }
  };

  // Column reordering handlers
  const handleColumnDragStart = (e: React.DragEvent, index: number) => {
    if (!reorderEnabled) return;
    setDraggedColumn(index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleColumnDragOver = (e: React.DragEvent, index: number) => {
    if (!reorderEnabled) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverColumn(index);
  };

  const handleColumnDrop = (e: React.DragEvent, dropIndex: number) => {
    if (!reorderEnabled || draggedColumn === null) return;
    e.preventDefault();

    if (draggedColumn === dropIndex) {
      setDraggedColumn(null);
      setDragOverColumn(null);
      return;
    }

    setDraggedColumn(null);
    setDragOverColumn(null);
    reorderColumns(draggedColumn, dropIndex);
  };

  const reorderColumns = (from: number, to: number) => {
    const newColumns = [...columns];
    const [removed] = newColumns.splice(from, 1);
    newColumns.splice(to, 0, removed);

    setColumns(newColumns);

    // Call callback if provided
    if (schema.onColumnsReorder) {
      schema.onColumnsReorder(newColumns);
    }
    // Design host: persist the new order to the object's field metadata.
    fieldAuthoring?.onReorderFields?.(newColumns.map((c) => c.accessorKey));
  };

  const handleColumnDragEnd = () => {
    setDraggedColumn(null);
    setDragOverColumn(null);
  };

  // objectstack#27365 — the host's per-row verdict narrows `editable` for one
  // row. Absent, or answering anything but `false`, the row follows
  // `editable`; a refused row reads exactly like a row of a read-only table.
  const rowMayEdit = (row: any): boolean => isRowEditable?.(row) !== false;

  // Cell editing handlers. `seed` (the select-first model's typing and
  // Backspace, objectstack#35687) opens the editor on that value instead of
  // the cell's; the cell's own value still decides what Escape restores.
  const startEdit = (row: any, columnKey: string, seed?: { value: unknown }) => {
    if (!editable || !rowMayEdit(row)) return;
    const rowKey = pendingRowKeyOf(row);

    // Already editing THIS cell — do nothing. Re-entering would reset `editValue`
    // from `pendingChanges`, and when a widget-injected editor commits via an
    // overlay (a lookup/select popover renders in a Portal, but React events
    // still bubble through the component tree to this cell's onClick), that reset
    // reads a stale `pendingChanges` — before the just-staged value has flushed —
    // and clobbers the freshly picked value. Guard on the synchronous ref (not
    // the `editingCell` state, which can read stale under batching/contention —
    // the intermittent CI failure #2150) so the re-entrant call is always caught.
    const active = editingCellRef.current;
    if (active !== null && active.rowKey === rowKey && active.columnKey === columnKey) return;

    const column = columns.find(col => col.accessorKey === columnKey);
    if (column?.editable === false) return;
    // A MASKED column never enters edit mode, on any trigger (objectui#10583):
    // the editor is seeded with the RAW row value below, so every editor —
    // the built-in inputs and a host's `renderCellEditor` alike — would draw
    // the credential the cell's mask hides. This is the one door Enter, click
    // and double-click all pass through.
    if (column?.masked) return;

    const cell: EditingCell = { rowKey, columnKey, row };
    editingCellRef.current = cell;
    setEditingCell(cell);
    setEditRefusal(null);

    // Check if there's a pending change for this cell, otherwise use current data value
    const rowChanges = pendingChanges.get(rowKey)?.changes;
    const currentValue = row[columnKey];
    const valueToEdit = seed ? seed.value : rowChanges?.[columnKey] ?? currentValue ?? '';
    setEditValue(valueToEdit);
    // Snapshot the cell's pending state so Escape/cancel can revert an injected
    // widget edit (which stages on every change) back to exactly what it was.
    editRevertRef.current = rowChanges && columnKey in rowChanges
      ? { had: true, value: rowChanges[columnKey], error: cellErrors.get(rowKey)?.[columnKey] }
      : { had: false, value: undefined };
  };

  /**
   * Commit the open edit. `false` when nothing was committed: no edit is open,
   * or the value was refused (objectstack#36023), and then the editor stays
   * open with what was typed and the reason under it.
   */
  const saveEdit = (force: boolean = false, explicitValue?: any): boolean => {
    if (!editingCell) return false;

    // Don't save if we're in cancelled state (unless forced)
    if (!force && editingCell === null) return false;

    const { rowKey, columnKey } = editingCell;
    // The record the editor is open on, as the table holds it now — or, if
    // the held rows no longer include it, the row the editor was opened on
    // (objectui#12310). Never the row now at the editor's old position.
    const row = heldRowOf(rowKey) ?? editingCell.row;

    // Discrete editors (select / checkbox) commit the chosen value synchronously
    // via `explicitValue` — their `setEditValue` hasn't flushed to state yet.
    // Otherwise the LAST value written, read from the synchronous mirror rather
    // than this render's `editValue`: a value staged earlier in the same event
    // (objectui#12664) has not reached state yet either.
    const valueToStage = explicitValue !== undefined ? explicitValue : editValueRef.current;

    // objectstack#36023 — a value that fails its rules is not written: the
    // editor stays open with the reader's input, and says why.
    const refusal = editRefusalOf(row, columnKey, valueToStage);
    if (refusal !== null) {
      setEditRefusal({ text: refusal, value: valueToStage });
      // A commit blurs the editor's control first (`flushInjectedEditor`): give it the caret back.
      const editor = tableRef.current?.querySelector<HTMLElement>('[data-slot="cell-editor-overlay"]');
      if (editor && !editor.contains(document.activeElement)) firstEditorControl(editor)?.focus({ preventScroll: true });
      return false;
    }

    // objectstack#35685 — a value the host asks to confirm first: the editor
    // closes, and the value is written only once the host says yes.
    if (holdForAnswer(rowKey, row, columnKey, valueToStage, editingCell.row, editRevertRef.current ?? undefined)) {
      exitEdit(false);
      return true;
    }

    // Update pending changes — or drop this cell's entry when the committed
    // value is the one the row loaded with (objectui#11816). An updater, so a
    // save that settled since this render is not undone (objectui#12322).
    const inFlight = sendingOf(rowKey);
    setPendingChanges((prev) => stageCellChange(prev, rowKey, row, columnKey, valueToStage, editingCell.row, inFlight));
    if (changesCell(row, columnKey, valueToStage, inFlight)) range.written(rowKey, columnKey);
    clearCellError(rowKey, columnKey);
    // objectstack#35685 — the select-first model saves the commit at once.
    requestAutosave(rowKey);

    // Call the legacy onCellChange callback if provided
    if (schema.onCellChange) {
      schema.onCellChange(rowIndexOf(rowKey), columnKey, valueToStage, row);
    }

    editRevertRef.current = null;
    editingCellRef.current = null;
    setEditingCell(null);
    setEditValue('');
    setEditRefusal(null);
    return true;
  };

  // Latest-ref to `saveEdit` so the document-level click-outside listener (whose
  // closure is captured once per edit session) always commits with the CURRENT
  // editValue rather than a stale one. Updated in an effect (after every render)
  // so it's current well before any user pointer event fires.
  const saveEditRef = useRef(saveEdit);
  useEffect(() => {
    saveEditRef.current = saveEdit;
    commitCellValueRef.current = commitCellValue;
    keepWaitingCommitsRef.current = keepWaitingCommits;
  });

  // The injected-editor commit contract (objectui#12664): before the table
  // commits an injected editor — Enter, or a pointer press outside it — it
  // blurs the control that holds focus inside the editor, so a widget that
  // reads its own input on blur stages that value first, exactly as it would
  // when a form's Save button takes focus. A widget that stages on every
  // change is unaffected: its blur stages nothing new.
  //
  // This is how a widget TELLS the seam its pending value without a new
  // member on the `renderCellEditor` context: `stage` was always the channel,
  // and `onBlur` is the widget's own declared DOM handler. What was missing
  // was the event — the click-outside listener runs on `pointerdown`, before
  // the browser moves focus, and Enter never moved focus at all, so a
  // commit-on-blur widget (the platform date picker, which parses its
  // locale-formatted text when it loses focus) had not staged when the table
  // read the value. Escape does NOT flush: it discards, so the widget's text
  // is never read.
  const flushInjectedEditor = () => {
    const el = injectedEditorElRef.current;
    if (!el || typeof document === 'undefined') return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && el.contains(focused)) focused.blur();
  };

  // Exit edit mode. When `revert` is true, roll the active cell's pending value
  // back to the snapshot taken when editing began (see `editRevertRef`) — this
  // is what makes Escape/cancel discard an injected widget's staged changes. For
  // built-in editors (which don't stage until commit) the snapshot equals the
  // live pending value, so the revert is a no-op.
  /** Roll the edit session's cell back to its snapshot (see `editRevertRef`). */
  const revertEditSession = (active: EditingCell, snap: KeptEdit | null) => {
    if (!snap) return;
    const { rowKey, columnKey } = active;
    setPendingChanges((prev) => {
      const cur = prev.get(rowKey);
      const staged = !!cur && columnKey in cur.changes;
      if (!staged && !snap.had) return prev; // nothing changed for this cell
      const next = new Map(prev);
      const rc = { ...(cur?.changes || {}) };
      if (snap.had) rc[columnKey] = snap.value;
      else delete rc[columnKey];
      if (Object.keys(rc).length > 0) next.set(rowKey, { row: cur?.row ?? active.row, startedOn: cur?.startedOn ?? active.row, changes: rc });
      else next.delete(rowKey);
      return next;
    });
    // A refused value comes back with its refusal, never as a plain value.
    const { error } = snap;
    if (snap.had && error !== undefined) setCellErrors((prev) => new Map(prev).set(rowKey, { ...prev.get(rowKey), [columnKey]: error }));
  };

  /**
   * objectstack#35685 — the host's confirmation of a value committed into a
   * select-first cell (`GridCellSelection.confirmCommit`), or `null` when it
   * asks none. Only a value that changes `kept`, what the cell held, is asked
   * about; the stored value never is, unless the row's running save is
   * replacing it. A value that takes the place of one still asked about
   * (`replaces`) always is: the host is the one to drop its older question.
   */
  const commitConfirmationOf = (
    rowKey: PendingRowKey,
    row: any,
    columnKey: string,
    value: unknown,
    startedOn: any,
    kept: KeptEdit,
    replaces: boolean,
  ): Promise<boolean> | null => {
    if (!autosaves || typeof cellSelection?.confirmCommit !== 'function') return null;
    if (!replaces) {
      if (isUnchangedCellValue(value, kept.had ? kept.value : startedOn?.[columnKey])) return null;
      if (!isOnTheWire(rowKey, columnKey) && isUnchangedCellValue(value, row?.[columnKey])) return null;
    }
    return cellSelection.confirmCommit(row, columnKey, value, startedOn) ?? null;
  };

  /** Whether the record's running save sent this cell. */
  const isOnTheWire = (rowKey: PendingRowKey, columnKey: string): boolean =>
    columnKey in (sendingOf(rowKey) ?? {});

  /** The question about a cell is over: its mark goes, unless a save of the cell is running. */
  const endAsk = (ask: AskedCommit) => {
    asksRef.current.delete(ask);
    setAskedEdits((prev) => withoutEdit(prev, ask.rowKey, ask.columnKey));
    setCellSaveState(ask.rowKey, [ask.columnKey], isOnTheWire(ask.rowKey, ask.columnKey) ? 'saving' : null);
  };

  /**
   * A commit still asked about is dropped: no answer writes it any more. The
   * host hears it as a commit back to the stored value, which takes the place
   * of the one it was asking about, so it opens no dialog for that one either.
   */
  const takeBackAsk = (ask: AskedCommit) => {
    endAsk(ask);
    const answer = cellSelection?.confirmCommit?.(ask.row, ask.columnKey, ask.row?.[ask.columnKey], ask.startedOn);
    void answer?.then(undefined, () => { /* nothing waits for it */ });
  };

  /**
   * Ask the host about a commit, and `true` when the value waits for an answer.
   * It then stays staged and drawn as being saved (objectstack#44659), so an
   * editor opened on the cell, a later commit and leaving the list all see it.
   * `opened` is what an editor opened on: an injected editor stages every
   * keystroke, so what is staged says nothing of a change by its commit. A
   * commit without an editor compares with what is staged. The same value again
   * leaves its question open; another one takes its place. `replaced` is the
   * commit a value asked about again had itself taken the place of.
   */
  const holdForAnswer = (rowKey: PendingRowKey, row: any, columnKey: string, value: unknown, startedOn: any, opened?: KeptEdit, replaced?: AskedCommit): boolean => {
    const older = askOn(rowKey, columnKey);
    const staged = pendingChanges.get(rowKey)?.changes ?? {};
    const kept = older?.kept ?? opened ?? (columnKey in staged
      ? { had: true, value: staged[columnKey], error: cellErrors.get(rowKey)?.[columnKey] }
      : { had: false, value: undefined });
    const same = older !== undefined && isUnchangedCellValue(value, older.value);
    const asked = same ? null : commitConfirmationOf(rowKey, row, columnKey, value, startedOn, kept, older !== undefined);
    if (older && !same) endAsk(older);
    if (!asked && !same) return false;
    const inFlight = sendingOf(rowKey);
    setPendingChanges((prev) => stageCellChange(prev, rowKey, row, columnKey, same ? older.value : value, startedOn, inFlight));
    if (!asked) return true;
    const ask: AskedCommit = { rowKey, columnKey, value, row, startedOn, kept, replaced: older ?? replaced };
    asksRef.current.add(ask);
    setAskedEdits((prev) => underWayEdits(prev, new Map([[rowKey, { [columnKey]: value }]])));
    clearCellError(rowKey, columnKey);
    setCellSaveState(rowKey, [columnKey], 'saving');
    settleCommitConfirmation(asked, ask);
    return true;
  };

  /**
   * Write a confirmed value once the host's answer comes, and hand focus back
   * to the selected cell either way (the host's dialog had it meanwhile). A no
   * is put back by the effect below. The answer about a value replaced since
   * says nothing.
   */
  const settleCommitConfirmation = (asked: Promise<boolean>, ask: AskedCommit) => {
    const release = holdRowEdit(ask.rowKey);
    const settle = (confirmed: boolean) => {
      if (asksRef.current.has(ask)) {
        if (confirmed) {
          endAsk(ask);
          commitCellValueRef.current(ask.row, ask.columnKey, ask.value, ask.startedOn);
        } else ask.declined = true;
        focusSelectionRef.current = true;
        bumpConfirmSettled();
      }
      release();
    };
    void asked.then(settle, () => settle(false));
  };

  const exitEdit = (revert: boolean) => {
    const active = editingCellRef.current;
    const snap = editRevertRef.current;
    editRevertRef.current = null;
    if (revert && active && autosaves && !isRowSaving(active.rowKey) && !askOn(active.rowKey, active.columnKey)) {
      // objectstack#35685 — Esc goes back to the stored value, a kept
      // (refused) edit of this cell included. While the row's save is on the
      // wire, or the host asks about the cell's value, it only takes back this
      // edit (below), as Esc on the selected cell leaves such a value alone.
      discardCellChange(active.rowKey, active.columnKey);
    } else if (revert && active) {
      revertEditSession(active, snap);
    }
    editingCellRef.current = null;
    setEditingCell(null);
    setEditValue('');
    setEditRefusal(null);
  };

  const cancelEdit = () => {
    // A built-in <input>'s ensuing blur must not re-save the value we're
    // discarding; injected editors have no such blur, so they call `exitEdit`
    // directly (setting this flag there would leak to the next built-in blur).
    skipBlurSaveRef.current = true;
    exitEdit(true);
  };

  // Stage an in-flight edit into pendingChanges WITHOUT closing the editor —
  // used by injected widget editors (multi-value pickers, free text) that
  // commit when the user moves on rather than on each keystroke/toggle. Mirrors
  // what saveEdit stages, minus the close.
  const stageEdit = (value: any) => {
    if (!editingCell) return;
    const { rowKey, columnKey } = editingCell;
    // The row the edit is addressed to, the way `saveEdit` addresses it.
    const row = heldRowOf(rowKey) ?? editingCell.row;
    const inFlight = sendingOf(rowKey);
    setEditValue(value);
    setPendingChanges((prev) => stageCellChange(prev, rowKey, row, columnKey, value, editingCell.row, inFlight));
    clearCellError(rowKey, columnKey);
  };

  // Commit the in-flight edit when the input loses focus (e.g. the user clicks
  // another cell). Without this, switching cells discards the typed value.
  const handleEditBlur = () => {
    if (skipBlurSaveRef.current) {
      skipBlurSaveRef.current = false;
      return;
    }
    saveEdit(true);
  };

  // Marks what a save sends as in flight until `settled` resolves, so a commit
  // on one of those cells during the save is staged (objectui#12322).
  const whileInFlight = async <T,>(
    sent: ReadonlyMap<PendingRowKey, Record<string, unknown>>,
    settled: () => Promise<T>,
  ): Promise<T> => {
    for (const [rowKey, changes] of sent) inFlightRef.current.set(rowKey, changes);
    try {
      return await settled();
    } finally {
      for (const [rowKey, changes] of sent) {
        if (inFlightRef.current.get(rowKey) === changes) inFlightRef.current.delete(rowKey);
      }
    }
  };

  // ── Per-cell autosave (objectstack#35685) ────────────────────────────────
  const setCellSaveState = (rowKey: PendingRowKey, columnKeys: readonly string[], state: 'saving' | 'saved' | null) => {
    setCellSaveStates((prev) => {
      const next = new Map(prev);
      const cells = { ...(prev.get(rowKey) ?? {}) };
      for (const key of columnKeys) {
        if (state) cells[key] = state;
        else delete cells[key];
      }
      if (Object.keys(cells).length > 0) next.set(rowKey, cells);
      else next.delete(rowKey);
      return next;
    });
  };
  /** A just-saved cell says so for a moment, then goes quiet. */
  const flashSaved = (rowKey: PendingRowKey, columnKeys: readonly string[]) => {
    setCellSaveState(rowKey, columnKeys, 'saved');
    const timer = setTimeout(() => {
      savedTimersRef.current.delete(timer);
      setCellSaveStates((prev) => {
        const cells = prev.get(rowKey);
        if (!cells || !columnKeys.some((key) => cells[key] === 'saved')) return prev;
        const rest = { ...cells };
        for (const key of columnKeys) if (rest[key] === 'saved') delete rest[key];
        const next = new Map(prev);
        if (Object.keys(rest).length > 0) next.set(rowKey, rest);
        else next.delete(rowKey);
        return next;
      });
    }, 1500);
    savedTimersRef.current.add(timer);
  };

  /** Ask for a record's autosave; it runs once the render holding the commit lands. */
  const requestAutosave = (rowKey: PendingRowKey) => {
    if (!autosaves) return;
    autosaveDueRef.current.add(rowKey);
    if (!saveHoldsRef.current.has(rowKey)) saveHoldsRef.current.set(rowKey, holdRowEdit(rowKey));
    setAutosaveTick((tick) => tick + 1);
  };

  // What a table that is gone still has to send once a row's running save is
  // over: commits that waited for it, and values confirmed since.
  const leftEditsRef = useRef<PendingChanges>(new Map());

  /**
   * The table goes away: no render is to come, so each row with a commit that
   * waits for its running save leaves its edits to that save's end
   * (objectstack#45227). What an open editor staged was not committed, and stays out.
   */
  const keepWaitingCommits = () => {
    const editing = editingCellRef.current;
    const before = editRevertRef.current;
    for (const rowKey of saveAgainRef.current) {
      const pending = pendingChanges.get(rowKey);
      if (!pending) continue;
      const changes = { ...pending.changes };
      if (editing && before && editing.rowKey === rowKey) {
        if (before.had) changes[editing.columnKey] = before.value;
        else delete changes[editing.columnKey];
      }
      leftEditsRef.current.set(rowKey, { ...pending, changes });
    }
  };

  /**
   * A row's save is over: an edit it sent, kept aside by the open editor or by
   * a question, is now the row's own value, or carries the refusal.
   */
  const settleKeptEdits = (rowKey: PendingRowKey, sent: Record<string, unknown>, errors: Record<string, string> | null) => {
    const settle = (columnKey: string, kept: KeptEdit | null) => {
      if (!kept?.had || !(columnKey in sent) || !Object.is(kept.value, sent[columnKey])) return;
      if (errors) kept.error = errors[columnKey];
      else Object.assign(kept, { had: false, value: undefined, error: undefined });
    };
    const editing = editingCellRef.current;
    if (editing && editing.rowKey === rowKey) settle(editing.columnKey, editRevertRef.current);
    for (const ask of asksRef.current) {
      if (ask.rowKey !== rowKey) continue;
      settle(ask.columnKey, ask.kept);
      if (!errors) ask.ownSave = ask.columnKey in sent ? 'cell' : 'row';
    }
  };

  /**
   * Send one record's pending edits as one update. Every edit the record still
   * holds goes, so a cell a refusal kept travels with the next commit on its
   * row; one the host still asks about does not. A commit made while the
   * record's save runs waits for it, and then sends what is left.
   */
  const autosaveRow = async (rowKey: PendingRowKey, pending: PendingRow | undefined) => {
    const sentChanges = Object.fromEntries(Object.entries(pending?.changes ?? {}).filter(([key]) => !askOn(rowKey, key)));
    if (!pending || Object.keys(sentChanges).length === 0 || !schema.onRowSave) {
      if (!isRowSaving(rowKey)) endSaveHold(rowKey);
      return;
    }
    if (isRowSaving(rowKey)) {
      saveAgainRef.current.add(rowKey);
      if (tableGoneRef.current) {
        const left = leftEditsRef.current.get(rowKey);
        leftEditsRef.current.set(rowKey, { ...pending, ...left, changes: { ...left?.changes, ...sentChanges } });
      }
      return;
    }
    runningSavesRef.current.add(rowKey);
    const sentKeys = Object.keys(sentChanges);
    const sent = new Map([[rowKey, sentChanges]]);
    const row = heldRowOf(rowKey) ?? pending.row;
    // The row sorts as it does now until the next load, whatever the save writes.
    setSortBasis((prev) => (prev.has(rowKey) ? prev : new Map(prev).set(rowKey, row)));
    setCellSaveState(rowKey, sentKeys, 'saving');
    setSendingEdits((prev) => new Map(prev).set(rowKey, sentChanges));
    try {
      await whileInFlight(sent, async () => {
        // The row the edits began on goes along only where the table has taken
        // another since (objectstack#44385).
        const { startedOn } = pending;
        if (startedOn === row) await schema.onRowSave?.(rowIndexOf(rowKey), sentChanges, row);
        else await schema.onRowSave?.(rowIndexOf(rowKey), sentChanges, row, startedOn);
      });
      const settled = settledOf(sent);
      setPendingChanges((prev) => removeSentEdits(prev, settled));
      leftEditsRef.current = removeSentEdits(leftEditsRef.current, settled);
      settleKeptEdits(rowKey, settled.get(rowKey)!, null);
      setRowCellErrors(rowKey, null);
      setRowRefusals((prev) => {
        if (!prev.has(rowKey)) return prev;
        const next = new Map(prev);
        next.delete(rowKey);
        return next;
      });
      setFailureNotice((prev) => (prev?.rowKey === rowKey ? null : prev));
      flashSaved(rowKey, sentKeys.filter((key) => !askOn(rowKey, key)));
      // Each saved cell by its column's header, in the locale's list
      // punctuation; a column with no header is never named by its key.
      const fields = sentKeys.flatMap((key) => {
        const header = columns.find((c) => c.accessorKey === key)?.header;
        return typeof header === 'string' && header !== '' ? [header] : [];
      });
      const said = fields.length > 0
        ? t('table.cellSavedAnnouncement', { fields: fields.join(t('validation.formInvalidJoiner')) })
        : t('table.cellSaved');
      setSaveAnnouncement((prev) => ({ seq: prev.seq + 1, text: said }));
    } catch (error) {
      // The edits stay pending and the cells keep what was typed. Each cell the
      // refusal names shows its own reason; a cell it does not name shows them
      // all. A named field the list cannot edit sends the reader to the record.
      console.error('Failed to save row:', error);
      setCellSaveState(rowKey, sentKeys.filter((key) => !askOn(rowKey, key)), null);
      // The environment was still starting and executed nothing
      // (objectstack#43218): the cell says so. It has no Save to point at.
      const notExecuted = notExecutedSaveMessage(error, t, { button: null });
      const lines = notExecuted ? [notExecuted] : saveRefusalLines([error]);
      const named = refusedCellsOf(error) ?? {};
      const editableHere = (field: string) => {
        const col = columns.find((c) => c.accessorKey === field);
        return !!col && col.editable !== false && !col.masked;
      };
      const cells: Record<string, string> = {};
      for (const [field, message] of Object.entries(named)) {
        if (columns.some((c) => c.accessorKey === field)) cells[field] = message;
      }
      for (const key of sentKeys) if (!(key in cells)) cells[key] = lines.join(' ');
      settleKeptEdits(rowKey, sentChanges, cells);
      for (const key of Object.keys(cells)) if (askOn(rowKey, key)) delete cells[key];
      setRowCellErrors(rowKey, cells);
      setRowRefusals((prev) => new Map(prev).set(rowKey, {
        lines,
        notExecuted: notExecuted !== null,
        needsRecord: Object.keys(named).some((field) => !editableHere(field)),
      }));
      setFailureNotice({ rowKey, columnKey: sentKeys[0] });
      // The refusal is said by the cell's own alert (`CellSaveFailure`), once;
      // the region drops an earlier "saved" so it is never read after it.
      setSaveAnnouncement((prev) => (prev.text === '' ? prev : { seq: prev.seq + 1, text: '' }));
    } finally {
      runningSavesRef.current.delete(rowKey);
      setSendingEdits((prev) => withoutKeys(prev, [rowKey]));
      const left = leftEditsRef.current.get(rowKey);
      leftEditsRef.current.delete(rowKey);
      if (left) void autosaveRow(rowKey, left);
      if (saveAgainRef.current.delete(rowKey)) requestAutosave(rowKey);
      else if (!autosaveDueRef.current.has(rowKey)) endSaveHold(rowKey);
    }
  };

  useEffect(() => {
    if (!autosaves || autosaveDueRef.current.size === 0) return;
    const due = Array.from(autosaveDueRef.current);
    autosaveDueRef.current.clear();
    for (const rowKey of due) {
      const waits = isRowSaving(rowKey);
      const save = autosaveRow(rowKey, pendingChanges.get(rowKey));
      if (waits) continue;
      rowSavesRef.current.set(rowKey, save);
      void save.finally(() => { if (rowSavesRef.current.get(rowKey) === save) rowSavesRef.current.delete(rowKey); });
    }
  }, [autosaveTick, pendingChanges]);

  /**
   * objectstack#45404 — a range write's records, from the paste on: their cells
   * draw the new values as being saved, and a cell committed on one meanwhile
   * is saved after. The write itself waits for the saves of its own records
   * that began before it, and for no other. What `run` refuses goes back to
   * the stored value.
   */
  const saveRangeRows: RangeTable['saveRows'] = (rows, run) => {
    const earlier = rows.flatMap(({ rowKey }) => rangeSavesRef.current.get(rowKey) ?? []);
    const save = writeRangeRows(rows, earlier, run);
    for (const { rowKey } of rows) rangeSavesRef.current.set(rowKey, save);
    return save.finally(() => {
      for (const { rowKey } of rows) if (rangeSavesRef.current.get(rowKey) === save) rangeSavesRef.current.delete(rowKey);
    });
  };
  const writeRangeRows = async (
    rows: Parameters<RangeTable['saveRows']>[0], earlier: Promise<unknown>[], run: Parameters<RangeTable['saveRows']>[1],
  ): ReturnType<RangeTable['saveRows']> => {
    const sent = new Map(rows.map(({ rowKey, changes }) => [rowKey, changes]));
    const releases = rows.map(({ rowKey }) => holdRowEdit(rowKey));
    const drawHolds = () => setRangeEdits(new Map(Array.from(rangeHoldsRef.current, ([rowKey, held]) => [rowKey, Object.assign({}, ...held)])));
    const drawSaving = () => {
      for (const { rowKey, changes } of rows) {
        for (const columnKey of Object.keys(changes)) clearCellError(rowKey, columnKey);
        setCellSaveState(rowKey, Object.keys(changes), 'saving');
      }
    };
    for (const { rowKey, row, changes } of rows) {
      rangeHoldsRef.current.set(rowKey, [...(rangeHoldsRef.current.get(rowKey) ?? []), changes]);
      setSortBasis((prev) => (prev.has(rowKey) ? prev : new Map(prev).set(rowKey, row)));
    }
    drawHolds();
    drawSaving();
    setPendingChanges((prev) => rows.reduce(
      (staged, { rowKey, row, changes }) => Object.entries(changes).reduce(
        (next, [columnKey, value]) => stageCellChange(next, rowKey, row, columnKey, value, row, changes), staged,
      ), prev,
    ));
    let refused: Awaited<ReturnType<typeof run>> = null;
    try {
      const saves = [...earlier, ...rows.flatMap(({ rowKey }) => rowSavesRef.current.get(rowKey) ?? [])];
      if (saves.length > 0) {
        await Promise.allSettled(saves);
        // An earlier save's end cleared what the cells they share said.
        drawSaving();
      }
      refused = await run();
      return refused;
    } finally {
      for (const { rowKey, changes } of rows) {
        const later = (rangeHoldsRef.current.get(rowKey) ?? []).filter((held) => held !== changes);
        if (later.length > 0) rangeHoldsRef.current.set(rowKey, later);
        else rangeHoldsRef.current.delete(rowKey);
      }
      const settled = settledOf(sent);
      setPendingChanges((prev) => removeSentEdits(prev, settled));
      leftEditsRef.current = removeSentEdits(leftEditsRef.current, settled);
      const kept = new Set((refused ?? []).map(({ row, columnKey }) => `${String(pendingRowKeyOf(row))}:${columnKey}`));
      for (const { rowKey, changes } of rows) {
        const columnKeys = Object.keys(changes);
        setCellSaveState(rowKey, columnKeys, null);
        if (refused) flashSaved(rowKey, columnKeys.filter((columnKey) => !kept.has(`${String(rowKey)}:${columnKey}`)));
        settleKeptEdits(rowKey, settled.get(rowKey)!, null);
        if (rangeHoldsRef.current.has(rowKey)) continue;
        const left = leftEditsRef.current.get(rowKey);
        leftEditsRef.current.delete(rowKey);
        if (left) void autosaveRow(rowKey, left);
        if (saveAgainRef.current.delete(rowKey)) requestAutosave(rowKey);
        else if (!autosaveDueRef.current.has(rowKey)) endSaveHold(rowKey);
      }
      drawHolds();
      for (const release of releases) release();
    }
  };

  /**
   * Esc on a cell whose edit is kept: the edit is dropped and the cell shows
   * the stored value again. The rest of the row's kept edits stay.
   */
  const discardCellChange = (rowKey: PendingRowKey, columnKey: string) => {
    setPendingChanges((prev) => {
      const cur = prev.get(rowKey);
      if (!cur || !(columnKey in cur.changes)) return prev;
      const next = new Map(prev);
      const rest = { ...cur.changes };
      delete rest[columnKey];
      if (Object.keys(rest).length > 0) next.set(rowKey, { ...cur, changes: rest });
      else next.delete(rowKey);
      return next;
    });
    const kept = pendingChanges.get(rowKey)?.changes;
    if (!kept || Object.keys(kept).every((key) => key === columnKey)) {
      // Nothing of the row is kept any more, so nothing of its refusal stands.
      setRowCellErrors(rowKey, null);
      setRowRefusals((prev) => {
        if (!prev.has(rowKey)) return prev;
        const next = new Map(prev);
        next.delete(rowKey);
        return next;
      });
      setFailureNotice((prev) => (prev?.rowKey === rowKey ? null : prev));
    } else {
      clearCellError(rowKey, columnKey);
      setFailureNotice((prev) => (prev?.rowKey === rowKey && prev?.columnKey === columnKey ? null : prev));
    }
  };

  // objectstack#44659 — the host said no: the cell goes back to what it held,
  // a refused value with its error, and one still to be sent asks for its save
  // again (the row's saves left it out meanwhile). A host may have written the
  // value on its own (the fill-in dialog); then the row's value shows, and
  // nothing is kept over it. What the table's own save brought is not that: it
  // comes with the save's render, or, for the cell itself, with a later read.
  useEffect(() => {
    for (const ask of Array.from(asksRef.current)) {
      const { rowKey, columnKey, kept, replaced } = ask;
      const held = heldRowOf(rowKey);
      const moved = held !== undefined && !isUnchangedCellValue(held[columnKey], ask.row?.[columnKey]);
      const own = moved && ask.ownSave !== undefined && !isUnchangedCellValue(held[columnKey], ask.value);
      if (own) ask.row = held;
      if (own || ask.ownSave === 'row') ask.ownSave = undefined;
      if (!ask.declined) continue;
      endAsk(ask);
      const written = moved && !own;
      const sending = isOnTheWire(rowKey, columnKey) && Object.is(sendingOf(rowKey)![columnKey], kept.value);
      let back: KeptEdit = kept.had && (sending || !written) ? kept : { had: false, value: undefined };
      if (replaced && !written) {
        back = { had: true, value: replaced.value };
        if (!holdForAnswer(rowKey, held ?? replaced.row, columnKey, replaced.value, replaced.startedOn, kept, replaced.replaced)) {
          commitCellValue(replaced.row, columnKey, replaced.value, replaced.startedOn);
        }
      } else if (back.had) {
        revertEditSession({ rowKey, columnKey, row: ask.startedOn }, back);
        if (back.error === undefined && !sending) requestAutosave(rowKey);
      } else discardCellChange(rowKey, columnKey);
      // The cell opened again meanwhile: on the value just taken back it closes.
      const editing = editingCellRef.current;
      if (!editing || editing.rowKey !== rowKey || editing.columnKey !== columnKey) continue;
      if (isUnchangedCellValue(editValueRef.current, ask.value)) exitEdit(false);
      else editRevertRef.current = back;
    }
  });

  // ── Keyboard navigation (objectui#11068) ──────────────────────────────────
  //
  // Arrow-key cell navigation on the WAI-ARIA grid pattern, behind
  // `keyboardNavigation`. Off — the default, and every host but `ObjectGrid`
  // leaves it off — nothing below changes the table: every data cell is its own
  // Tab stop (`tabIndex={0}`), the markup carries no grid role, and the arrows
  // do what the browser does with them.
  //
  // On, the table is a `grid` and its data cells are a ROVING tab stop: exactly
  // one of them is in the Tab sequence (`tabIndex` 0, the rest -1), so Tab
  // reaches the cells once instead of once per cell. That cell is the one that
  // last held focus — a click, a Tab, an arrow — and the first cell of the first
  // row until one has. Its position is clamped to the page on every render, so a
  // shorter page, a filter or a removed column never leaves the grid with NO
  // cell in the Tab sequence.
  //
  // Only the data cells rove. A widget a cell renders (a record link, a row's
  // action menu, a selection checkbox) keeps its own Tab stop: it is the cell
  // renderer's markup, not this table's, and taking it out of the sequence
  // would leave it with no keyboard path at all.
  const tableRef = useRef<HTMLTableElement | null>(null);

  /**
   * objectui#12463 — the scroll shadow at the edge the columns run toward (the
   * right, or the left in a right-to-left page): drawn while more columns
   * remain past it and gone at the far end. It replaces the box's static inset shadow,
   * which the table cells' own opaque backgrounds painted over, so it never
   * showed. The overlay sits beside the box (not inside it, or it would scroll
   * away with the content), at the seam where the content slides under the
   * right-pinned columns (the auto-pinned row-actions column), and clear of
   * the box's own vertical scrollbar. `pointer-events-none`: it never takes a
   * click, and being absolutely positioned it moves no layout. A grouped
   * sub-table (`disableInnerScroll`) scrolls in a shared ancestor and draws
   * none.
   */
  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  // Whether columns remain to the right: the shared overflow read
  // (objectui#12708), the same one `ObjectGrid`'s grouped scroller and a
  // page's own table use. Only the shadow's PLACEMENT is this table's own.
  const overflowRight = useHorizontalOverflow(scrollBoxRef, { disabled: disableInnerScroll });
  // objectstack#35548 — the frozen columns draw no rule of their own: their
  // edge shadow shows only once the rows are scrolled sideways under them.
  const [scrolledX, setScrolledX] = useState(false);
  useLayoutEffect(() => {
    const box = scrollBoxRef.current;
    if (disableInnerScroll || !box || frozenColumns <= 0) {
      setScrolledX(false);
      return;
    }
    const read = () => setScrolledX(Math.abs(box.scrollLeft) > 0);
    read();
    box.addEventListener('scroll', read, { passive: true });
    return () => box.removeEventListener('scroll', read);
  }, [disableInnerScroll, frozenColumns]);
  const [rightShadow, setRightShadow] = useState<{ right: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const box = scrollBoxRef.current;
    if (!overflowRight || !box) {
      setRightShadow(null);
      return;
    }
    const measure = () => {
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(box) : null;
      const borderX = cs ? (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0) : 0;
      const borderY = cs ? (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0) : 0;
      const scrollbarY = Math.max(0, box.offsetWidth - box.clientWidth - borderX);
      const scrollbarX = Math.max(0, box.offsetHeight - box.clientHeight - borderY);
      let pinnedRight = 0;
      const headerRow = headerRowRef.current;
      if (headerRow) {
        columns.forEach((col, index) => {
          if (!isPinnedRightColumn(col)) return;
          const cell = headerRow.children[leadingCellCount + index] as HTMLElement | undefined;
          if (cell) pinnedRight += cell.getBoundingClientRect().width;
        });
      }
      const right = Math.round(scrollbarY + pinnedRight + (cs ? parseFloat(isRightToLeft(box) ? cs.borderLeftWidth : cs.borderRightWidth) || 0 : 0));
      const bottom = Math.round(scrollbarX + (cs ? parseFloat(cs.borderBottomWidth) || 0 : 0));
      setRightShadow((prev) => (prev && prev.right === right && prev.bottom === bottom ? prev : { right, bottom }));
    };
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(box);
      if (tableRef.current) observer.observe(tableRef.current);
    }
    return () => observer?.disconnect();
  }, [overflowRight, columns, leadingCellCount, paginatedData.length]);

  /**
   * objectstack#35446 — while the table is wider than its box, the box draws
   * its scrollbar at rest ({@link SIDEWAYS_SCROLLBAR_CLASSES}): columns out of
   * view are announced by the bar itself, in a narrowed main area as anywhere,
   * not only once the pointer is over the box. A table that fits keeps the
   * shared hover-only bar (objectui#12708). A grouped sub-table
   * (`disableInnerScroll`) scrolls in a shared ancestor and draws no bar.
   */
  const [scrollsSideways, setScrollsSideways] = useState(false);
  useLayoutEffect(() => {
    const box = scrollBoxRef.current;
    if (disableInnerScroll || !box) {
      setScrollsSideways(false);
      return;
    }
    const read = () => setScrollsSideways(box.scrollWidth - box.clientWidth > 1);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(box);
    if (tableRef.current) observer.observe(tableRef.current);
    return () => observer.disconnect();
  }, [disableInnerScroll, columns, paginatedData.length]);

  const [rovingCell, setRovingCell] = useState<{ rowIndex: number; colIndex: number }>({ rowIndex: 0, colIndex: 0 });
  const rovingRowIndex = Math.max(0, Math.min(rovingCell.rowIndex, paginatedData.length - 1));
  const rovingColIndex = Math.max(0, Math.min(rovingCell.colIndex, columns.length - 1));

  const rove = (rowIndex: number, colIndex: number) => {
    setRovingCell((prev) =>
      prev.rowIndex === rowIndex && prev.colIndex === colIndex ? prev : { rowIndex, colIndex });
  };

  const focusGridCell = (rowIndex: number, colIndex: number) => {
    const cell = tableRef.current?.querySelector<HTMLElement>(`[data-grid-cell="${rowIndex}:${colIndex}"]`);
    if (!cell) return;
    rove(rowIndex, colIndex);
    cell.focus();
  };

  /**
   * The cell an arrow / Home / End press moves to, or `null` when the key is
   * not a navigation key. At an edge the answer is the cell itself: the key is
   * still the grid's (the page must not scroll under a focused cell), and focus
   * stays put, as the pattern asks.
   */
  const navigationTarget = (
    e: React.KeyboardEvent,
    rowIndex: number,
    colIndex: number,
    shifted = false,
  ): { rowIndex: number; colIndex: number } | null => {
    // Shift / Alt / Meta combinations belong to the browser and the OS (text
    // selection, history, app shortcuts); Ctrl only qualifies Home / End.
    // `shifted` asks where Shift extends a range to (objectstack#45404).
    if (e.shiftKey !== shifted || e.altKey || e.metaKey) return null;
    const lastRow = paginatedData.length - 1;
    const lastCol = columns.length - 1;
    if (e.ctrlKey) {
      if (e.key === 'Home') return { rowIndex: 0, colIndex: 0 };
      if (e.key === 'End') return { rowIndex: lastRow, colIndex: lastCol };
      return null;
    }
    switch (e.key) {
      case 'ArrowUp': return { rowIndex: Math.max(0, rowIndex - 1), colIndex };
      case 'ArrowDown': return { rowIndex: Math.min(lastRow, rowIndex + 1), colIndex };
      // The side keys follow the screen: in a right-to-left page the next column is on the left.
      case 'ArrowLeft':
      case 'ArrowRight': {
        const forward = (e.key === 'ArrowRight') !== isRightToLeft(e.currentTarget);
        return { rowIndex, colIndex: forward ? Math.min(lastCol, colIndex + 1) : Math.max(0, colIndex - 1) };
      }
      case 'Home': return { rowIndex, colIndex: 0 };
      case 'End': return { rowIndex, colIndex: lastCol };
      default: return null;
    }
  };

  // ── The select-first cell model (objectstack#35684, objectstack#35687) ──
  //
  // Behind `GridCellSelection` (a host's choice, never metadata). One cell is
  // SELECTED: it carries an outline ring that moves no layout, and focus sits
  // in an invisible text box inside it, the type catcher. An input method only
  // composes into an editable element, so the box is what lets a composition
  // that starts on a selected cell keep its first syllable: the composed text
  // opens the editor when the input method hands it over, and the keys pressed
  // while composing are never read as Enter, Esc, Tab or arrows. What is
  // typed or pasted there opens the editor (or, pasted, writes the cell); the
  // box itself never holds a value.
  //
  // Kept by record and column, like an edit (objectui#12310): a re-read that
  // moves or drops the row moves or drops the selection with it. Focus moves
  // to the catcher only after the reader acted on the grid
  // (`focusSelectionRef`), never because the rows changed under it.
  const [selectedCell, setSelectedCellKey] = useState<{ rowKey: PendingRowKey; columnKey: string } | null>(null);
  const selectedRowIndex = selectedCell ? paginatedData.findIndex((r) => pendingRowKeyOf(r) === selectedCell.rowKey) : -1;
  const selectedColIndex = selectedCell ? columns.findIndex((c) => c.accessorKey === selectedCell.columnKey) : -1;
  const selectedPos = selectedRowIndex >= 0 && selectedColIndex >= 0
    ? { rowIndex: selectedRowIndex, colIndex: selectedColIndex }
    : null;
  // objectstack#35689 — whether the host holds the selected cell read-only
  // (`GridCellSelection.describeCell`), for its `aria-readonly`. Asked as a
  // cell becomes selected, and again only when what the answer reads changes:
  // the row is re-read, or the host hands the grid a new value (an answer it
  // was waiting on arrived). Not asked per render (a host keeps its value
  // stable: `GridCellSelection.describeCell`); every render reads this.
  const selectedRow = selectedPos ? paginatedData[selectedPos.rowIndex] : undefined;
  const selectedColumnKey = selectedPos ? columns[selectedPos.colIndex].accessorKey : undefined;
  const [selectedHostReadOnly, setSelectedHostReadOnly] = useState<{ row: unknown; columnKey: string } | null>(null);
  useLayoutEffect(() => {
    const readOnly = selectedRow !== undefined && selectedColumnKey !== undefined
      && !!cellSelection?.describeCell?.(selectedRow, selectedColumnKey)?.readOnlyReason;
    setSelectedHostReadOnly((prev) => {
      if (!readOnly || selectedColumnKey === undefined) return null;
      return prev !== null && prev.row === selectedRow && prev.columnKey === selectedColumnKey
        ? prev
        : { row: selectedRow, columnKey: selectedColumnKey };
    });
  }, [selectedRow, selectedColumnKey, cellSelection]);
  const setSelectedCell = (pos: { rowIndex: number; colIndex: number } | null) =>
    setSelectedCellKey(pos ? { rowKey: pendingRowKeyOf(paginatedData[pos.rowIndex]), columnKey: columns[pos.colIndex].accessorKey } : null);
  // objectstack#35688 — a selected cell whose content is cut off shows it in
  // full on a layer over the cell. Measured after the selection draws.
  // It opens when the selection lands on such a cell, not when an edit there
  // ends; Esc, a click elsewhere or an arrow key closes it.
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const selectedPosKey = selectedPos ? `${selectedPos.rowIndex}:${selectedPos.colIndex}` : null;
  const previewSeenKeyRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const landed = selectedPosKey !== previewSeenKeyRef.current;
    previewSeenKeyRef.current = selectedPosKey;
    if (!selectedPosKey || editingCell || !landed) { setPreviewKey(null); return; }
    const display = tableRef.current?.querySelector<HTMLElement>('[data-selected-cell] [data-slot="cell-display"]');
    setPreviewKey(isCellContentTruncated(display ?? null) ? selectedPosKey : null);
  }, [selectedPosKey, editingCell]);
  // The preview's size, taken as the editor replaces it, so the layer does not jump.
  const [editorSeedSize, setEditorSeedSize] = useState<CellOverlaySize | null>(null);
  // objectstack#36023 — the open editor is a panel under its cell (`GridCellFacts.editor`).
  const [editorBelow, setEditorBelow] = useState(false);
  const focusSelectionRef = useRef(false);
  useEffect(() => {
    if (!focusSelectionRef.current || editingCell) return;
    focusSelectionRef.current = false;
    tableRef.current?.querySelector<HTMLElement>('[data-slot="cell-type-catcher"]')?.focus();
  });
  const [composing, setComposing] = useState(false);
  const composingRef = useRef(false);
  // Why the cell an edit was asked of opens no editor, drawn on that cell.
  const [cellNotice, setCellNotice] = useState<{ rowIndex: number; colIndex: number; text: string } | null>(null);

  // objectstack#35795 — an edit or a write asked while the host still reads
  // what decides it (`GridCellFacts.checking`), asked again when that read
  // settles. One at a time: a newer ask, another selected cell or an open
  // editor drops it.
  type WaitingAct = { rowKey: PendingRowKey; columnKey: string; run: (rowIndex: number, colIndex: number) => void };
  const waitingEditRef = useRef<WaitingAct | null>(null);
  const retryWaitingEditRef = useRef<(waiting: WaitingAct) => void>(() => {});
  /** Say on the cell that it is being checked, and ask `run` again once `settled` settles. */
  const waitForChecking = (
    rowIndex: number,
    colIndex: number,
    row: any,
    col: TableColumn,
    checking: { text: string; settled: Promise<unknown> },
    run: WaitingAct['run'],
  ) => {
    setCellNotice({ rowIndex, colIndex, text: checking.text });
    const waiting: WaitingAct = { rowKey: pendingRowKeyOf(row), columnKey: col.accessorKey, run };
    waitingEditRef.current = waiting;
    const retry = () => {
      if (waitingEditRef.current !== waiting) return;
      waitingEditRef.current = null;
      retryWaitingEditRef.current(waiting);
    };
    checking.settled.then(retry, retry);
  };

  const selectCell = (rowIndex: number, colIndex: number) => {
    const row = paginatedData[rowIndex];
    const col = columns[colIndex];
    if (row === undefined || col === undefined) return;
    range.collapse();
    // objectstack#45404 — a cell the last paste left as it was says why.
    const mark = range.markOf(pendingRowKeyOf(row), col.accessorKey);
    setCellNotice(mark === undefined ? null : { rowIndex, colIndex, text: mark });
    const waiting = waitingEditRef.current;
    if (waiting && (waiting.rowKey !== pendingRowKeyOf(row) || waiting.columnKey !== col.accessorKey)) {
      waitingEditRef.current = null;
    }
    // objectstack#35685 — a selected cell whose edit a refusal kept says why.
    const rowKey = pendingRowKeyOf(row);
    setFailureNotice(cellErrors.get(rowKey)?.[col.accessorKey] !== undefined ? { rowKey, columnKey: col.accessorKey } : null);
    rove(rowIndex, colIndex);
    if (selectedPos?.rowIndex === rowIndex && selectedPos.colIndex === colIndex) {
      // Selected already, so no render follows to move the focus: a click on
      // the cell took it to the cell itself, where a typed key is lost.
      focusSelectionRef.current = false;
      tableRef.current?.querySelector<HTMLElement>('[data-slot="cell-type-catcher"]')?.focus();
      return;
    }
    focusSelectionRef.current = true;
    setSelectedCell({ rowIndex, colIndex });
    cellSelection?.onCellSelect?.(row, col.accessorKey);
  };

  const factsOf = (row: any, col: TableColumn) => cellSelection?.describeCell?.(row, col.accessorKey) ?? null;

  /** What a cell holds: the value of an edit still to be saved, or the record's. */
  const heldValueOf = (row: any, col: TableColumn): unknown => {
    const staged = pendingChanges.get(pendingRowKeyOf(row))?.changes;
    return staged && col.accessorKey in staged ? staged[col.accessorKey] : columnValueOf(row, col);
  };
  // objectstack#45404 — a range of cells around the selected one (`./dataTableRange`).
  const range = useTableRange({
    selection: selectFirst ? cellSelection : null,
    rows: paginatedData,
    columns,
    keyOf: pendingRowKeyOf,
    selected: selectedPos,
    element: () => tableRef.current,
    selectCell: (rowIndex, colIndex) => selectCell(rowIndex, colIndex),
    valueOf: heldValueOf,
    editable: (row, col) => editable && col.editable !== false && !col.masked && rowMayEdit(row),
    sameValue: isUnchangedCellValue,
    notice: (text) => setCellNotice(text !== null && selectedPos ? { ...selectedPos, text } : null),
    refocus: () => {
      const focused = document.activeElement;
      if (focused !== null && focused !== document.body && !tableRef.current?.contains(focused)) return;
      focusSelectionRef.current = true;
      bumpConfirmSettled();
    },
    announce: (text) => setSaveAnnouncement((prev) => ({ seq: prev.seq + 1, text })),
    saveRows: saveRangeRows,
    t,
  });

  // objectstack#36015 — the host's reference cells: a chip in one opens its
  // record in place on a single click, and the cell draws an edit button.
  const referenceCells = cellSelection?.referenceCells ?? null;
  const isReferenceColumn = (col: TableColumn) => !!referenceCells?.isReferenceColumn(col.accessorKey);

  // objectstack#36015 — while set, a click on a cell's opener follows it: the
  // open button or Ctrl/Cmd+Enter is clicking it on the reader's behalf.
  const followingOpenerRef = useRef(false);
  /** Opens what the cell draws (its first opener); `false` when it draws none. */
  const openCellOpener = (cell: Element): boolean => {
    const opener = firstCellOpener(cell);
    if (!opener) return false;
    followingOpenerRef.current = true;
    try {
      opener.click();
    } finally {
      followingOpenerRef.current = false;
    }
    return true;
  };

  /**
   * objectstack#36023 — why the open editor's value may not be committed, or
   * `null`: first what the browser itself cannot read in the editor's input (a
   * number box holding letters, an email box holding no address), then the
   * host's rules for the cell (`GridCellFacts.validate`).
   */
  /** Why a committed value is refused (`''`: refused, and the editor already says why), or `null`. */
  const editRefusalOf = (row: any, columnKey: string, value: unknown): string | null => {
    const editor = tableRef.current?.querySelector<HTMLElement>('[data-slot="cell-editor-overlay"]');
    const unreadable = editor
      ? Array.from(editor.querySelectorAll('input')).find((input) => input.validity?.badInput || input.validity?.typeMismatch)
      : undefined;
    if (unreadable) {
      // An in-cell face that already says why under its box (a number box's
      // own bad-input line) is refused without a second sentence.
      if (unreadable.getAttribute('aria-invalid') === 'true') return '';
      if (unreadable.type === 'number') return t('table.cellNotNumber');
      if (unreadable.type === 'email') return t('validation.email');
      if (unreadable.type === 'url') return t('validation.url');
      return t('table.cellInvalid');
    }
    const col = columns.find((c) => c.accessorKey === columnKey);
    return (col && factsOf(row, col)?.validate?.(value)) || null;
  };

  /** Why this cell opens no editor, or `null` when it opens one. */
  const readOnlyReasonOf = (row: any, col: TableColumn): string | null => {
    const reason = factsOf(row, col)?.readOnlyReason;
    if (reason) return reason;
    return editable && col.editable !== false && !col.masked && rowMayEdit(row) ? null : t('table.cellReadOnly');
  };

  /** Open the editor on a cell, or say on the cell why it opens none. */
  const attemptEdit = (rowIndex: number, colIndex: number, seed?: { value: unknown }) => {
    const row = paginatedData[rowIndex];
    const col = columns[colIndex];
    if (row === undefined || col === undefined) return;
    const reason = readOnlyReasonOf(row, col);
    if (reason) {
      setCellNotice({ rowIndex, colIndex, text: reason });
      return;
    }
    // Asked again when what decides it has been read; it says so meanwhile.
    const checking = factsOf(row, col)?.checking;
    if (checking) {
      waitForChecking(rowIndex, colIndex, row, col, checking, (r, c) => attemptEdit(r, c, seed));
      return;
    }
    waitingEditRef.current = null;
    range.collapse();
    range.unmark(pendingRowKeyOf(row), col.accessorKey);
    // A rating is set in place (digits, a click on a star); it opens no editor.
    if (starsOf(row, col) !== null) return;
    setCellNotice(null);
    const preview = previewKey === `${rowIndex}:${colIndex}`
      ? tableRef.current?.querySelector<HTMLElement>('[data-slot="cell-preview-overlay"]')
      : null;
    const rect = preview?.getBoundingClientRect();
    // A panel under the cell does not take the size of the preview it replaces.
    const below = factsOf(row, col)?.editor === 'below';
    setEditorSeedSize(rect && !below ? { width: rect.width, height: rect.height } : null);
    setEditorBelow(below);
    setSelectedCell({ rowIndex, colIndex });
    startEdit(row, col.accessorKey, seed);
  };
  // Read at settle time, so the retry sees the rows, the selection and the
  // editor as they are then, not as they were when the edit was asked.
  retryWaitingEditRef.current = (waiting) => {
    if (editingCellRef.current) return;
    if (!selectedCell || selectedCell.rowKey !== waiting.rowKey || selectedCell.columnKey !== waiting.columnKey) return;
    const rowIndex = paginatedData.findIndex((r) => pendingRowKeyOf(r) === waiting.rowKey);
    const colIndex = columns.findIndex((c) => c.accessorKey === waiting.columnKey);
    if (rowIndex < 0 || colIndex < 0) return;
    waiting.run(rowIndex, colIndex);
  };

  /**
   * Write a value into a cell without an editor: the commit `saveEdit` makes.
   * `confirmedOn` is the row the reader was asked about, once they said yes.
   */
  const commitCellValue = (row: any, columnKey: string, value: unknown, confirmedOn?: any) => {
    const rowKey = pendingRowKeyOf(row);
    const held = heldRowOf(rowKey) ?? row;
    // objectstack#35685 — a toggle or a paste is asked about as an editor's commit is.
    if (confirmedOn === undefined && holdForAnswer(rowKey, held, columnKey, value, held)) return;
    // The list was left while the host still asked: no render is to come, so the save starts here.
    if (tableGoneRef.current) {
      void autosaveRow(rowKey, { row: held, startedOn: confirmedOn ?? held, changes: { [columnKey]: value } });
      return;
    }
    const inFlight = sendingOf(rowKey);
    setPendingChanges((prev) => stageCellChange(prev, rowKey, held, columnKey, value, confirmedOn ?? held, inFlight));
    if (changesCell(held, columnKey, value, inFlight)) range.written(rowKey, columnKey);
    clearCellError(rowKey, columnKey);
    schema.onCellChange?.(rowIndexOf(rowKey), columnKey, value, held);
    requestAutosave(rowKey);
  };

  /** What a cell does with a value it is handed rather than edited: a toggle or a paste. */
  const writeCell = (rowIndex: number, colIndex: number, valueOf: (row: any, col: TableColumn) => unknown) => {
    const row = paginatedData[rowIndex];
    const col = columns[colIndex];
    if (row === undefined || col === undefined) return;
    const reason = readOnlyReasonOf(row, col);
    if (reason) {
      setCellNotice({ rowIndex, colIndex, text: reason });
      return;
    }
    const value = valueOf(row, col);
    if (value === undefined) return;
    // Written once what decides the write has been read, the value worked out
    // again then; it says so meanwhile.
    const checking = factsOf(row, col)?.checking;
    if (checking) {
      waitForChecking(rowIndex, colIndex, row, col, checking, (r, c) => writeCell(r, c, valueOf));
      return;
    }
    waitingEditRef.current = null;
    range.collapse();
    range.unmark(pendingRowKeyOf(row), col.accessorKey);
    commitCellValue(row, col.accessorKey, value);
  };

  const togglesCell = (row: any, col: TableColumn) => factsOf(row, col)?.toggles ?? col.type === 'boolean';
  /** The star count of a rating cell set in place (objectstack#36023), or `null`. */
  const starsOf = (row: any, col: TableColumn): number | null => {
    const stars = factsOf(row, col)?.stars;
    // Whole stars first, then the floor: a host's 0.5 is no scale at all.
    const whole = typeof stars === 'number' && Number.isFinite(stars) ? Math.floor(stars) : 0;
    return whole > 0 ? whole : null;
  };
  // No stars is a clear, refused like any clear on a required field (objectstack#36023).
  const setStars = (rowIndex: number, colIndex: number, count: number) =>
    count > 0 ? writeCell(rowIndex, colIndex, () => count) : clearCell(rowIndex, colIndex);
  const toggleCell = (rowIndex: number, colIndex: number) => writeCell(rowIndex, colIndex, (row, col) => {
    const staged = pendingChanges.get(pendingRowKeyOf(row))?.changes;
    const current = staged && col.accessorKey in staged ? staged[col.accessorKey] : row[col.accessorKey];
    return current !== true;
  });
  /** Backspace or Delete on the selected cell: emptied and saved, or said why not. */
  const clearCell = (rowIndex: number, colIndex: number) => writeCell(rowIndex, colIndex, (row, col) => {
    // A two-state cell has no empty state to go to.
    if (togglesCell(row, col)) return undefined;
    const refusal = factsOf(row, col)?.clearRefusal;
    if (refusal) {
      setCellNotice({ rowIndex, colIndex, text: refusal });
      return undefined;
    }
    return null;
  });
  /**
   * Pasted text written into a cell: converted as the column reads text, then
   * held to the checks the cell's editor holds a committed value to
   * (`GridCellFacts.validate`), so a paste never saves what typing the same
   * text would refuse (objectstack#36289). Text that stands for no value of
   * the column, or a value the checks refuse, leaves the cell as it is and
   * says why on it.
   */
  const pasteIntoCell = (rowIndex: number, colIndex: number, source: ClipboardCell) => writeCell(rowIndex, colIndex, (row, col) => {
    const read = readClipboardCell(col, factsOf(row, col), source, t);
    if ('value' in read) return read.value;
    setCellNotice({ rowIndex, colIndex, text: read.reason });
    return undefined;
  });
  /** The clipboard pasted from the selected cell on: over the range, or into the one cell. */
  const pasteTable = (rowIndex: number, colIndex: number, pasted: ClipboardTable | null, text: string) => {
    if (!pasted || range.paste(pasted, rowIndex, colIndex)) return;
    // Where no block can be written, the cell takes the whole text.
    const source = pasted.length === 1 && pasted[0].length === 1 ? pasted[0][0] : { text };
    if (source.text !== '') pasteIntoCell(rowIndex, colIndex, source);
  };

  /** Where a row and a column are drawn on this page, or `null` when either is not. */
  const cellIndexOf = (rowKey: PendingRowKey, columnKey: string): { rowIndex: number; colIndex: number } | null => {
    const rowIndex = paginatedData.findIndex((r) => pendingRowKeyOf(r) === rowKey);
    const colIndex = columns.findIndex((c) => c.accessorKey === columnKey);
    return rowIndex < 0 || colIndex < 0 ? null : { rowIndex, colIndex };
  };

  /**
   * The clipboard's text pasted into a cell, as a paste on the selected cell
   * is (objectstack#36289). The browser may refuse to hand the text over (no
   * clipboard API, the reader declined, the page lacks focus); the cell then
   * says so and names the keyboard paste, which needs no permission.
   */
  const pasteTableAtRef = useRef(pasteTable);
  pasteTableAtRef.current = pasteTable;
  const pasteClipboardInto = (row: any, columnKey: string) => {
    const rowKey = pendingRowKeyOf(row);
    const sayUnavailable = () => {
      const at = cellIndexOf(rowKey, columnKey);
      if (at) setCellNotice({ ...at, text: t('table.pasteUnavailable') });
    };
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (typeof clipboard?.readText !== 'function') {
      whenRowContextMenuClosed(sayUnavailable);
      return;
    }
    // Asked at once, inside the click that chose Paste (a browser may grant the
    // read only then); written once the menu has closed.
    clipboard.readText().then(
      (text) => whenRowContextMenuClosed(() => {
        // Read where the cell is once the text arrives: the rows may have moved.
        const at = cellIndexOf(rowKey, columnKey);
        if (at) pasteTableAtRef.current(at.rowIndex, at.colIndex, readTable(text), text);
      }),
      () => whenRowContextMenuClosed(sayUnavailable),
    );
  };

  /** Text typed or composed on the selected cell. */
  const typeIntoCell = (rowIndex: number, colIndex: number, text: string) => {
    const row = paginatedData[rowIndex];
    const col = columns[colIndex];
    if (text === '' || row === undefined || col === undefined) return;
    const facts = factsOf(row, col);
    if ((facts?.typing ?? defaultTyping(col)) === 'open') {
      attemptEdit(rowIndex, colIndex);
      return;
    }
    const converted = facts?.fromText ? facts.fromText(text) : defaultValueFromText(col, text);
    attemptEdit(rowIndex, colIndex, { value: converted !== undefined ? converted : text });
  };

  /**
   * After Enter or Tab committed the selected cell's edit (objectstack#36023):
   * Enter stays on the cell, with the focus back on it; Tab moves right and
   * Shift+Tab left.
   */
  const commitMoves = (e: React.KeyboardEvent) => {
    if (!selectedPos) return;
    const { rowIndex, colIndex } = selectedPos;
    if (e.key !== 'Tab') {
      focusSelectionRef.current = true;
      return;
    }
    selectCell(rowIndex, Math.max(0, Math.min(columns.length - 1, colIndex + (e.shiftKey ? -1 : 1))));
  };

  /** The selected cell's keys, while no editor is open (an open editor owns every key). */
  const handleSelectFirstKeyDown = (e: React.KeyboardEvent, rowIndex: number, colIndex: number) => {
    if (isImeKey(e) || editingCell) return;
    // The cell or its catcher, not a widget inside it: a record link keeps Enter.
    const target = e.target as HTMLElement;
    const onCatcher = target.matches('[data-slot="cell-type-catcher"]');
    if (target !== e.currentTarget && !onCatcher) return;
    const row = paginatedData[rowIndex];
    const col = columns[colIndex];
    if (row === undefined || col === undefined) return;
    const bare = !e.ctrlKey && !e.metaKey && !e.altKey;
    if (e.key === 'Escape') {
      const rowKey = pendingRowKeyOf(row);
      if (range.dismiss()) e.preventDefault();
      else if (cellNotice) setCellNotice(null);
      else if (previewKey !== null) {
        // objectstack#35688 — the full-content preview closes; the cell stays selected.
        e.preventDefault();
        setPreviewKey(null);
      } else if (autosaves && pendingChanges.get(rowKey)?.changes && col.accessorKey in pendingChanges.get(rowKey)!.changes && !isRowSaving(rowKey) && !askOn(rowKey, col.accessorKey)) {
        // objectstack#35685 — a kept (refused) edit: Esc drops it.
        e.preventDefault();
        discardCellChange(rowKey, col.accessorKey);
      } else if (selectedPos) {
        e.preventDefault();
        focusGridCell(rowIndex, colIndex);
        setSelectedCell(null);
      }
      return;
    }
    setCellNotice(null);
    if (onCatcher && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      // objectstack#36015 — Ctrl/Cmd+Enter opens what the selected cell draws;
      // in a reference cell, its first chip's record, in place.
      const chip = isReferenceColumn(col) ? firstRecordChip(e.currentTarget) : null;
      if (chip && referenceCells) {
        e.preventDefault();
        referenceCells.openRecord(chip.objectName, chip.recordId);
      } else if (openCellOpener(e.currentTarget)) {
        e.preventDefault();
      }
      return;
    }
    const next = navigationTarget(e, rowIndex, colIndex);
    if (next) {
      e.preventDefault();
      selectCell(next.rowIndex, next.colIndex);
      return;
    }
    const reach = onCatcher && range.end ? navigationTarget(e, range.end.rowIndex, range.end.colIndex, true) : null;
    if (reach) {
      // objectstack#45404 — Shift moves the far end of the range.
      e.preventDefault();
      range.extendTo(reach.rowIndex, reach.colIndex);
      return;
    }
    if (e.key === 'Tab' && bare) {
      // Along the row, then on to the next one; at either end of the page
      // Tab leaves the grid, as it does any widget.
      const at = rowIndex * columns.length + colIndex + (e.shiftKey ? -1 : 1);
      if (at < 0 || at >= paginatedData.length * columns.length) return;
      e.preventDefault();
      selectCell(Math.floor(at / columns.length), at % columns.length);
      return;
    }
    if (!onCatcher) {
      // Focus on the bare cell (after Esc): the first key selects it again.
      if (bare && (isPrintableKey(e) || e.key === 'Enter' || e.key === 'F2')) {
        e.preventDefault();
        selectCell(rowIndex, colIndex);
      }
      return;
    }
    if ((e.key === 'Enter' || e.key === 'F2') && bare && !e.shiftKey) {
      e.preventDefault();
      // objectstack#35688 — a two-state cell flips in place; it opens no layer.
      if (togglesCell(row, col)) toggleCell(rowIndex, colIndex);
      else attemptEdit(rowIndex, colIndex);
    } else if (e.key === ' ' && bare && togglesCell(row, col)) {
      // A two-state cell flips; on any other cell Space is typed like any key
      // and opens the editor (the catcher reads it).
      e.preventDefault();
      toggleCell(rowIndex, colIndex);
    } else if (bare && /^[0-9]$/.test(e.key) && starsOf(row, col) !== null) {
      // objectstack#36023 — a digit on a rating sets that many stars, at most its
      // scale; 0 clears it, as Backspace does.
      e.preventDefault();
      setStars(rowIndex, colIndex, Math.min(Number(e.key), starsOf(row, col)!));
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && bare) {
      // objectstack#36023 — the cell is cleared and saved at once; a cell the
      // host refuses to clear (a required field, a required rating included)
      // says why and keeps its value.
      e.preventDefault();
      if (!range.clear()) clearCell(rowIndex, colIndex);
    }
    // A printable key lands in the catcher, which reads it (`typeIntoCell`).
  };

  /**
   * A cell's value to the clipboard: Ctrl/Cmd+C on the selected cell, and the
   * cell menu's Copy (objectstack#36289). A MASKED column copies NOTHING
   * (objectui#10583): the producer drew a mask, so no copy hands out what the
   * cell hides.
   */
  const copyCellValue = (row: any, columnKey: string) => {
    const column = columns.find((col) => col.accessorKey === columnKey);
    if (column?.masked) return;
    const value: any = column ? columnValueOf(row, column) : row[columnKey];
    const toText = column ? factsOf(row, column)?.toText : undefined;
    const text = value == null ? '' : toText ? toText(value) : String(value);
    navigator.clipboard?.writeText(text).catch(() => {
      // Fallback for environments without clipboard API
    });
  };

  const handleCellKeyDown = (e: React.KeyboardEvent, rowIndex: number, colIndex: number, columnKey: string) => {
    if (selectFirst) {
      if (!isCommandLetter(e, 'c')) {
        handleSelectFirstKeyDown(e, rowIndex, colIndex);
        return;
      }
    } else if (keyboardNavigation) {
      // The cell itself, not a widget inside it: a link, a picker or an editor
      // keeps the keys it handles.
      if (!editingCell && e.target === e.currentTarget) {
        const next = navigationTarget(e, rowIndex, colIndex);
        if (next) {
          e.preventDefault();
          focusGridCell(next.rowIndex, next.colIndex);
          return;
        }
      }
    }

    // Copy cell value with Ctrl+C / Cmd+C, CapsLock on or off.
    if (isCommandLetter(e, 'c') && !editingCell) {
      // objectui#13188 — text the viewer selected in this cell is what they
      // copy: the browser's own copy runs. A masked cell never gets here
      // with its default intact — the mask rule below goes first.
      if (!columns.find((col) => col.accessorKey === columnKey)?.masked && hasTextSelectionIn(e.currentTarget)) return;
      e.preventDefault();
      if (selectFirst && range.copy(rowIndex, colIndex)) return;
      // A MASKED column copies NOTHING (objectui#10583) — the producer drew a
      // mask, so the keyboard must not hand out what the cell hides. The
      // detail page's house shape (objectui#8440, option A): no copy at all,
      // ⛔ not the bullets — which is also why `preventDefault()` above stays:
      // measured in Chromium, letting the default run copies a selected mask
      // as `••••••`, the payload that ruling refused. `copyCellValue` then
      // copies nothing of a masked cell.
      const globalIdx = (effectivePage - 1) * pageSize + rowIndex;
      const row = sortedData[manualPagination ? rowIndex : globalIdx];
      if (row) copyCellValue(row, columnKey);
    }
  };

  const handleEditKeyDown = (e: React.KeyboardEvent) => {
    // A key the input method owns picks or moves a candidate (objectstack#35687).
    if (isImeKey(e)) return;
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      // Already saving here; suppress the redundant save the ensuing blur triggers.
      skipBlurSaveRef.current = true;
      const committed = saveEdit(true);
      // A refused value keeps the editor, whose next blur saves as before.
      if (!committed) skipBlurSaveRef.current = false;
      // The select-first model (objectstack#36023): Enter saves and stays on
      // the cell, Tab moves right, Shift+Tab left.
      if (committed) commitMoves(e);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      focusSelectionRef.current = true;
      cancelEdit();
    }
  };

  // Auto-focus on edit input when entering edit mode. The select-first model
  // keeps what was typed or what the cell held, caret after it.
  useEffect(() => {
    if (editingCell && editInputRef.current) {
      editInputRef.current.focus();
      caretToEnd(editInputRef.current);
    }
  }, [editingCell]);

  // …and an injected editor takes the caret the same way (objectstack#35687):
  // its first control, once it has drawn one (a lazily loaded picker draws it
  // a few frames late). Before this the caret stayed on the cell.
  useEffect(() => {
    if (!editingCell) return undefined;
    let frame = 0;
    let frames = 0;
    const place = () => {
      const host = injectedEditorElRef.current;
      if (!host || host.contains(document.activeElement)) return;
      const control = firstEditorControl(host);
      if (control) {
        control.focus({ preventScroll: true });
        caretToEnd(control);
      } else if (++frames < 30) frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [editingCell]);

  // Commit a host-injected widget editor on click-outside (objectui#2321).
  //
  // Built-in `<input>` editors commit via their own onBlur (handleEditBlur). The
  // widgets injected through `renderCellEditor` (text, number, date, lookup, …)
  // never receive one — not because they cannot deliver it (they can, and do:
  // see `injectedEditorElRef` above and `64d937c53`) but because nothing on
  // this seam passes it to them — so without this they stay stuck in edit mode
  // when the user clicks away. A capture-phase document listener (capture so a cell's
  // own `stopPropagation` can't hide it) commits the staged value and exits edit
  // mode when the pointer goes down truly outside the editor — but NOT inside a
  // Radix overlay the widget itself opened (a lookup popover / record-picker
  // dialog renders in a portal at <body> yet is logically part of the editor).
  // Only armed while an INJECTED editor is mounted (`injectedEditorElRef` set);
  // built-in editors keep their existing blur path untouched.
  useEffect(() => {
    if (!editingCell) return;
    const onPointerDown = (e: PointerEvent) => {
      const el = injectedEditorElRef.current;
      if (!el) return; // built-in editor → its own onBlur handles the commit
      const target = e.target as Node | null;
      if (!target || el.contains(target)) return; // inside the editor itself
      if (target instanceof Element) {
        // A transient popper (Popover/Select/Menu) the widget opened. Guard on
        // `!contains(el)` so a popper that merely HOSTS the grid never suppresses
        // the commit — only one stacked ABOVE the editor does.
        const popper = target.closest('[data-radix-popper-content-wrapper]');
        if (popper && !popper.contains(el)) return;
        // A dialog/sheet the widget opened (e.g. the lookup record-picker) —
        // again only when it's a nested overlay above the editor, not the modal
        // that happens to contain the whole grid.
        const dialog = target.closest('[role="dialog"],[role="alertdialog"]');
        if (dialog && !dialog.contains(el)) return;
      }
      // Truly outside → commit the staged value and exit edit mode, matching the
      // built-in inputs' commit-on-blur. The focused control is blurred first
      // (objectui#12664): this runs before the browser moves focus, so a
      // widget that reads its input on blur would otherwise not have staged.
      flushInjectedEditor();
      if (saveEditRef.current(true)) return;
      // objectstack#36023 — a refused value keeps the editor open: this press
      // and the click it makes do nothing, so the reader can correct it or
      // press Escape.
      e.preventDefault();
      e.stopPropagation();
      const swallowClick = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      document.addEventListener('click', swallowClick, { capture: true, once: true });
      // A press that makes no click (a drag) leaves no listener behind.
      window.setTimeout(() => document.removeEventListener('click', swallowClick, { capture: true }), 1000);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [editingCell]);

  // objectui#11682 — read back what the auto-sized columns DREW, for the
  // width estimate (`autoSizedWidths`). Each such column's header label and
  // display cells carry `AUTO_WIDTH_ATTR`; what they hold is the formatted
  // content the column's own renderer produced (the display locale's grouping
  // and currency, a percent's conversion and its bar, a lookup's resolved
  // name, a select's badge), so the estimate never re-derives it.
  //
  // Read in a layout effect after every commit, so the first frame the user
  // sees is already sized from the drawn content, and measured only when what
  // was drawn changed (`drawnSizeSignature`): a commit that draws the same
  // text in the same cells costs two queries and no layout. Read again when a
  // cell's content changes AFTER this table rendered (a lookup cell resolves
  // its name asynchronously, inside its own component), through a
  // MutationObserver on the body; when the table changes size (a table shown
  // from a hidden panel is laid out for the first time); and once the fonts
  // have loaded (a width read in a fallback font is not the drawn one). Text
  // and nodes only are observed: the probe and the style writes a re-size
  // makes are attribute changes, and the state is replaced only when a size
  // moved, so a read can never feed itself.
  //
  // Skipped while a cell is edited: its display element is unmounted for the
  // editor, and a read then would size its column without it. Skipped too while
  // rows arrive in steps (objectstack#46313): the last step is a change of the
  // body, so the observer reads all of them once. That one read redraws the
  // table as a transition, for with thousands of rows a redraw takes a second.
  const rowsArrivingRef = useRef(false);
  const sizesOwedRef = useRef(false);
  const tableBodyRef = useRef<HTMLTableSectionElement | null>(null);
  const drawnSignatureRef = useRef<string | null>(null);
  // The last read, mirrored so an equal read writes no state at all (and so
  // costs this table no commit).
  const drawnSizesRef = useRef<DrawnColumnSizes | null>(null);
  const readDrawnSizesRef = useRef<(force?: boolean) => void>(() => {});
  useLayoutEffect(() => {
    readDrawnSizesRef.current = (force = false) => {
      const body = tableBodyRef.current;
      if (rowsArrivingRef.current) sizesOwedRef.current = true;
      if (!body || editingCellRef.current || rowsArrivingRef.current) return;
      const write = sizesOwedRef.current ? startTransition : (set: () => void) => set();
      sizesOwedRef.current = false;
      const { heads, cells } = drawnSizeTargets(headerRowRef.current, body);
      const signature = drawnSizeSignature([...heads, ...cells]);
      if (!force && signature === drawnSignatureRef.current) return;
      const next = measureDrawnColumnSizes(heads, cells);
      // The chip floors, once per data load (objectui#12708): the first read
      // that is laid out after the rows on screen changed.
      // The props, not `data`: a grouped table's `data` is a memoised flatten.
      const load = [rowGroups ?? rawData, effectivePage, pageSize] as const;
      const prevLoad = chipFloorLoadRef.current;
      if (next.cellPx && !(prevLoad && load.every((v, i) => v === prevLoad[i]))) {
        chipFloorLoadRef.current = load;
        const floors: Record<string, number> = {};
        for (const col of columns) {
          const need = col.chips === true ? next.cellPx[col.accessorKey] : undefined;
          if (need !== undefined) floors[col.accessorKey] = need;
        }
        write(() => setChipFloors((prev) => (sameNumberRecord(prev, floors) ? prev : floors)));
      }
      // A read with nothing laid out is not remembered, so the next commit or
      // resize reads again instead of keeping the text-only estimate.
      drawnSignatureRef.current = next.px ? signature : null;
      if (drawnSizesRef.current && sameDrawnSizes(drawnSizesRef.current, next)) return;
      drawnSizesRef.current = next;
      write(() => setDrawnSizes(next));
    };
    readDrawnSizesRef.current();
  });
  useEffect(() => {
    const body = tableBodyRef.current;
    if (!body) return;
    const read = () => readDrawnSizesRef.current();
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(read);
    mutations?.observe(body, { subtree: true, childList: true, characterData: true });
    const table = tableRef.current;
    const resizes = typeof ResizeObserver === 'undefined' || !table ? null : new ResizeObserver(read);
    if (table) resizes?.observe(table);
    let live = true;
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    fonts?.ready?.then(() => { if (live) readDrawnSizesRef.current(true); });
    return () => {
      live = false;
      mutations?.disconnect();
      resizes?.disconnect();
    };
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      document.removeEventListener('mousemove', handleResizeMove);
      document.removeEventListener('mouseup', handleResizeEnd);
    };
  }, []);

  // Check if all rows on current page are selected
  const allPageRowsSelected = paginatedData.length > 0 && paginatedData.every((row, idx) => {
    const globalIndex = (effectivePage - 1) * pageSize + idx;
    const rowId = getRowId(row, globalIndex);
    return selectedRowIds.has(rowId);
  });
  
  const somePageRowsSelected = paginatedData.some((row, idx) => {
    const globalIndex = (effectivePage - 1) * pageSize + idx;
    const rowId = getRowId(row, globalIndex);
    return selectedRowIds.has(rowId);
  }) && !allPageRowsSelected;

  // objectui#11816 — the trailing `rowActions` column is an EDIT column, not an
  // actions column, when nothing can put a row menu in it: the table is
  // editable with a save path, and no menu handler is supplied. Its cells then
  // only ever hold a modified row's cancel/save pair. That is the shape
  // `ObjectGrid` builds — its row menu lives in a host column of its own,
  // already headed "Actions" — so titling this one "Actions" as well drew two
  // columns of that name side by side. It is headed by the pencil the
  // toolbar's "Edit inline" toggle carries, named `table.edit` for assistive
  // tech. The same three menu inputs `DataTableRowActionsMenu` reads.
  const rowMenuDeclared = !!(
    schema.onRowEdit ||
    schema.onRowDelete ||
    (Array.isArray(schema.rowActionDefs) && schema.rowActionDefs.length > 0 && schema.onRowActionDef)
  );
  const rowActionsColumnIsEditOnly = editable && !rowMenuDeclared;
  // objectstack#35685 — a table that saves each cell as it is committed never
  // draws the edit-only column: a list ends on its last data column
  // (objectstack#35554). A select-first table that stages (no `onRowSave`)
  // shows it only while a row has pending changes, as objectstack#35684 did.
  const drawRowActionsColumn = rowActions && !rowActionsColumnIsEditOnly;

  /**
   * objectstack#36289 — what the table does with the data cell a row context
   * menu opened on, for the host to draw as that cell's items: Copy as
   * Ctrl/Cmd+C does, Paste as a paste on the selected cell does, Clear as
   * Backspace does. Each is left out where the table would refuse it, so a
   * host draws it unavailable rather than offering what does nothing.
   */
  const cellMenuOf = (
    row: any,
    columnKey: string,
  ): { copy?: () => void; paste?: () => void; clear?: () => void } | undefined => {
    const col = columns.find((c) => c.accessorKey === columnKey);
    if (!col) return undefined;
    const rowKey = pendingRowKeyOf(row);
    const drawnAt = cellIndexOf(rowKey, columnKey);
    if (drawnAt && range.holds(drawnAt.rowIndex, drawnAt.colIndex)) {
      // objectstack#45404 — opened inside the range, the items act on all of it.
      return {
        copy: () => { range.copy(drawnAt.rowIndex, drawnAt.colIndex); },
        ...(range.writable
          ? {
              paste: () => pasteClipboardInto(row, columnKey),
              clear: () => whenRowContextMenuClosed(() => { range.clear(); }),
            }
          : {}),
      };
    }
    const writable = readOnlyReasonOf(row, col) === null;
    const clearable = writable && !togglesCell(row, col) && !factsOf(row, col)?.clearRefusal;
    return {
      ...(col.masked ? {} : { copy: () => { if (!drawnAt || !range.copy(drawnAt.rowIndex, drawnAt.colIndex)) copyCellValue(row, columnKey); } }),
      ...(writable ? { paste: () => pasteClipboardInto(row, columnKey) } : {}),
      ...(clearable
        ? {
            clear: () => whenRowContextMenuClosed(() => {
              const at = cellIndexOf(rowKey, columnKey);
              if (at) clearCell(at.rowIndex, at.colIndex);
            }),
          }
        : {}),
    };
  };

  /**
   * objectstack#28434 — the items ONE row's context menu opens with, or `null`
   * for the browser's own menu.
   *
   * A host that draws its own (`renderRowContextMenu` — `ObjectGrid`) decides
   * alone. Otherwise the table draws its own only where it draws its own row
   * "⋮" column: Open, then that row's "⋮" items. Never for a row inside a
   * selection of two or more — a selection is a bulk act, and this table holds
   * no bulk actions to offer it — and never on a row with nothing to offer.
   */
  const rowContextMenuItems = (row: any, selected: boolean, column?: string): React.ReactNode => {
    if (schema.renderRowContextMenu) {
      const cell = column !== undefined ? cellMenuOf(row, column) : undefined;
      const items = schema.renderRowContextMenu(row, cell ? { selected, column, cell } : { selected });
      return items === false || items === undefined ? null : items;
    }
    if (!rowActions || rowActionsColumnIsEditOnly) return null;
    if (selected && selectedRowIds.size >= 2) return null;
    const plan = planDataTableRowMenu({
      onRowOpen: schema.onRowOpen,
      onRowEdit: schema.onRowEdit,
      onRowDelete: rowDeleteHandlerOf(schema, row),
      editPredicates: schema.rowEditPredicates,
      deletePredicates: schema.rowDeletePredicates,
      customActions: gatedDataTableRowActions(schema, rowMenuMayInvoke),
      row,
      scope: rowMenuScope,
    });
    if (plan.count === 0 && !schema.onRowClick) return null;
    return <DataTableRowContextMenuItems schema={schema} row={row} t={t} />;
  };

  /**
   * Open the row context menu from a right-click (`contextmenu`) or from the
   * keyboard (the context-menu key, Shift+F10) on a row — or leave the event to
   * the browser: a touch long-press, the targets `keepsBrowserContextMenu`
   * names, and a row with nothing to offer all keep the browser's menu.
   */
  const openRowContextMenu = (
    e: React.MouseEvent<HTMLTableRowElement> | React.KeyboardEvent<HTMLTableRowElement>,
    row: any,
    selected: boolean,
  ) => {
    const target = e.target as HTMLElement;
    const rowEl = e.currentTarget;
    const fromKeyboard = e.type === 'keydown';
    if (!fromKeyboard) {
      // Event time, not the clock: both events carry it from the same origin,
      // and the handler stays free of a render-time impure call.
      if (e.timeStamp - rowContextMenuKeyboardAtRef.current < 500) {
        // The browser's own echo of the key press that just opened the menu.
        e.preventDefault();
        return;
      }
      const pointerType = (e.nativeEvent as PointerEvent).pointerType || rowPointerTypeRef.current;
      if (pointerType === 'touch') return;
    }
    if (keepsBrowserContextMenu(target, rowEl)) return;
    // The data cell the menu opened on (objectstack#36290): its column's
    // accessor, for the host's cell-level items.
    const column = target.closest<HTMLElement>('[data-cell-column]')?.getAttribute('data-cell-column') ?? undefined;
    const items = rowContextMenuItems(row, selected, column);
    if (items == null) return;
    e.preventDefault();
    const pointer = fromKeyboard ? null : (e as React.MouseEvent);
    let x: number;
    let y: number;
    if (pointer && (pointer.clientX !== 0 || pointer.clientY !== 0)) {
      x = pointer.clientX;
      y = pointer.clientY;
    } else {
      // The keyboard has no pointer: open below the focused element.
      x = startEdgeX(target);
      y = target.getBoundingClientRect().bottom;
    }
    if (fromKeyboard) rowContextMenuKeyboardAtRef.current = e.timeStamp;
    const focusable = fromKeyboard ? target : target.closest<HTMLElement>('[tabindex]');
    rowContextMenuReturnFocusRef.current = focusable && rowEl.contains(focusable) ? focusable : null;
    rowContextMenuClosedOutsideRef.current = false;
    rowContextMenuShownRef.current = true;
    afterRowContextMenuRef.current = [];
    setRowContextMenu({ row, selected, column, x, y });
  };
  // The open menu's items, re-asked each render so they follow the row.
  const openRowContextMenuItems = rowContextMenu
    ? rowContextMenuItems(rowContextMenu.row, rowContextMenu.selected, rowContextMenu.column)
    : null;
  const showToolbar = searchEnabled || exportable || (showSelectionCount && selectable && selectedRowIds.size > 0);

  // The span of a row drawn as one cell across the table: the leading utility
  // cell, every column, the row-actions cell and the add-column cell.
  const fullRowColSpan = columns.length + leadingCellCount + (drawRowActionsColumn ? 1 : 0) + (addColumnEnabled ? 1 : 0);

  // What the body draws, in order. Flat: the data rows. Grouped (objectui#12620):
  // per group, its band, its data rows and its optional footer. A data row
  // keeps its index in `paginatedData`, so selection, keyboard navigation and
  // every per-row callback read a grouped row exactly as a flat one.
  type BodyItem =
    | { kind: 'row'; row: any; rowIndex: number }
    | { kind: 'band'; group: RowGroup }
    | { kind: 'footer'; group: RowGroup };
  const bodyItems: BodyItem[] = groupLayout
    ? groupLayout.flatMap(({ group, start, length }) => [
      { kind: 'band' as const, group },
      ...paginatedData.slice(start, start + length).map((row, at) => ({ kind: 'row' as const, row, rowIndex: start + at })),
      ...(group.footer != null ? [{ kind: 'footer' as const, group }] : []),
    ])
    : paginatedData.map((row, rowIndex) => ({ kind: 'row' as const, row, rowIndex }));

  return (
    <div className={`flex flex-col h-full gap-2 sm:gap-4 ${className || ''}`}>
      {/* Toolbar */}
      {showToolbar && (
        <div data-slot="table-toolbar" className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2 sm:gap-4 flex-none">
          <div className="flex items-center gap-2 flex-1">
            {searchEnabled && (
              <div className="relative w-full sm:max-w-sm flex-1">
                <Search className="absolute start-2 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder={t('table.search')}
                  value={activeSearch}
                  onChange={(e) => applySearch(e.target.value)}
                  className="ps-8"
                />
              </div>
            )}
          </div>
          
          <div className="flex flex-wrap items-center gap-2">
            {exportable && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleExport}
                disabled={sortedData.length === 0}
              >
                <Download className="h-4 w-4 me-2" />
                {t('table.exportCSV')}
              </Button>
            )}
            
            {showSelectionCount && selectable && selectedRowIds.size > 0 && (
              <div className="text-sm text-muted-foreground">
                {t('table.selected', { count: selectedRowIds.size })}
              </div>
            )}
          </div>

        </div>
      )}

      {/* objectstack#35689 — the one live region a cell save is said in. It is
          drawn for the table's whole life: a region that appears with its words
          in it is often not read. */}
      {autosaves && (
        <div data-slot="cell-save-announcer" aria-live="polite" aria-atomic="true" className="sr-only">
          {saveAnnouncement.text !== '' && <span key={saveAnnouncement.seq}>{saveAnnouncement.text}</span>}
        </div>
      )}

      {/* Table. When `borderless`, drop the rounded frame so the table sits
          flush against its container. The outer box holds the scroll box and
          the right-edge scroll shadow beside it (objectui#12463). */}
      <div className={cn("relative", !disableInnerScroll && "flex flex-col flex-1 min-h-0")}>
      <div
        ref={scrollBoxRef}
        data-testid="data-table-scroll-box"
        // The element that scrolls, for a host that reads whether the table
        // overflows it (objectstack#29945: a record page's body table).
        data-table-scroll-box=""
        className={cn(
        "relative bg-background",
        // When embedded in a shared scroll container (grouped grid), let the
        // table overflow outward instead of creating its own scrollbar so all
        // sub-tables share one horizontal scrollbar with aligned columns.
        disableInnerScroll
          ? "overflow-visible"
          : ["flex-1 min-h-0 overflow-auto [-webkit-overflow-scrolling:touch]", scrollsSideways ? SIDEWAYS_SCROLLBAR_CLASSES : HOVER_SCROLLBAR_CLASSES],
        !borderless && "rounded-md border",
      )}>
        {/* This div is already the (bounded) scroll container for BOTH axes —
            or, in grouped mode, the table overflows into a shared ancestor
            scroller. Either way the shadcn <Table>'s default `overflow-auto`
            wrapper must NOT create a second, height-unbounded scroll context;
            otherwise the horizontal scrollbar drops to the bottom of all rows
            and is only reachable after scrolling to the last row. */}
        <Table
          ref={tableRef}
          containerClassName="overflow-visible"
          // objectui#11068 — the WAI-ARIA grid pattern's container role, which
          // tells assistive tech the arrow keys move between cells. Only when
          // the table really does that; otherwise it stays a plain table.
          role={keyboardNavigation ? 'grid' : undefined}
          aria-multiselectable={selectFirst || undefined}
          // No text is selected while the pointer drags over cells.
          className={range.dragging ? 'select-none' : undefined}
        >
          {caption && <TableCaption>{caption}</TableCaption>}
          {/* The header's layer: above the pinned body cells (z-10), which come
              later in the document and would win a tie, and below a page's own
              sticky bars (z-20) and the cell under an open layer
              (CELL_OVERLAY_HOST_CLASS). The z-20 of the header's pinned cells
              counts only inside this row. */}
          <TableHeader className="sticky top-0 bg-background z-15">
            <TableRow ref={headerRowRef}>
              {selectable && (
                <TableHead className={cn(LEADING_CELL_WIDTH, "bg-background", showRowNumbers ? "px-0" : LEADING_CELL_INSET, frozenColumns > 0 && "sticky start-0 z-20")}>
                  {/* Select-all is a multi-select affordance; a 'single' view
                      keeps the column (alignment) but offers no way to select
                      more than one row (#2941). */}
                  {/* objectui#13293 — with row numbers on, the rows centre their
                      checkbox and number in the leading cell, so select-all is
                      centred too; without them both sit at the cell's start.
                      The centred cells drop their side padding: the base cell
                      zeroes the right padding of any cell holding a checkbox,
                      and a 12px/0 cell centres its text 6px right of the
                      absolutely placed checkbox. */}
                  {selectionMode === 'multiple' && (
                    <div data-slot="select-all" className={cn("flex items-center", showRowNumbers && "justify-center")}>
                      <TriStateCheckbox
                        checked={allPageRowsSelected ? true : somePageRowsSelected ? 'indeterminate' : false}
                        onCheckedChange={handleSelectAll}
                        aria-label={t('table.selectAllRows')}
                      />
                    </div>
                  )}
                </TableHead>
              )}
              {/* With selection on, the row number shares the select-all
                  column's cell (objectui#12423), so `#` heads it only alone. */}
              {showRowNumbers && !selectable && (
                <TableHead className={cn(LEADING_CELL_WIDTH, "bg-background text-center px-3", frozenColumns > 0 && "sticky start-0 z-20")}>
                  <span className="text-xs text-muted-foreground">#</span>
                </TableHead>
              )}
              {columns.map((col, index) => {
                // `fitContent` columns hug their content (no fixed width /
                // char-estimate) so inline row-action buttons never get clipped.
                const isFit = col.fitContent === true
                  && !columnWidths[col.accessorKey] && !col.width;
                const columnWidth = isFit
                  ? '1%'
                  : resolvedColumnWidth(col);
                const isDragging = draggedColumn === index;
                const isDragOver = dragOverColumn === index;
                const isFrozen = frozenColumns > 0 && index < frozenColumns;
                // Right-pinned columns (e.g. the auto-pinned row-actions column)
                // carry their sticky class via `col.className`. The header cell
                // otherwise appends a `relative` position utility below, which —
                // because `cn` is tailwind-merge — would win over that `sticky`
                // and let the header scroll away while its body cells stay pinned.
                // Detect it here so we skip `relative` and re-assert the pin.
                const isPinnedRight = isPinnedRightColumn(col);
                const pinnedRightOffset = isPinnedRight ? measuredStickyRights?.[col.accessorKey] : undefined;
                const frozenOffset = isFrozen
                  ? measuredStickyLefts?.[leadingCellCount + index]
                    ?? columns.slice(0, index).reduce((sum, c, i) => {
                      if (i < frozenColumns) {
                        const w = resolvedColumnWidth(c);
                        return sum + (typeof w === 'number' ? w : w ? parseInt(String(w), 10) || 150 : 150);
                      }
                      return sum;
                    }, leadingCellCount * 40)
                  : undefined;
                
                return (
                  <TableHead
                    key={col.accessorKey}
                    // Which column this header is, for a host that reads the
                    // rendered table (objectui#12725: Studio's canvas selects
                    // the column a header click names). Nothing else in the
                    // header carries the key on every column.
                    data-column-key={col.accessorKey}
                    className={cn(
                      col.className,
                      (isColumnSortable(col) || headerMenuOn(col)) && 'cursor-pointer select-none',
                      // A header that opens the column menu is a tab stop (objectstack#35876).
                      headerMenuOn(col) && 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                      isDragging && 'opacity-50',
                      isDragOver && 'border-s-2 border-primary',
                      col.align === 'right' && 'text-right',
                      col.align === 'center' && 'text-center',
                      isFit && 'whitespace-nowrap',
                      'group bg-background',
                      fieldAuthoring?.columnMarks?.[col.accessorKey] && fieldAuthoring.markedColumnClassName,
                      // `relative` anchors the resize handle; a sticky cell is
                      // already its own positioning context, so only add it when
                      // the column isn't right-pinned (else it clobbers sticky).
                      !isPinnedRight && 'relative',
                      // Re-assert the pin AFTER col.className so tailwind-merge
                      // keeps it, and bump above body pinned cells (z-10).
                      isPinnedRight && 'sticky end-0 z-20',
                      isFrozen && 'sticky z-20',
                      isFrozen && index === frozenColumns - 1 && scrolledX && FROZEN_EDGE_SHADOW,
                    )}
                    style={{ 
                      width: columnWidth,
                      minWidth: columnWidth,
                      ...longTextStyles[col.accessorKey],
                      ...(isFrozen && { insetInlineStart: frozenOffset }),
                      ...(pinnedRightOffset ? { insetInlineEnd: pinnedRightOffset } : {}),
                    }}
                    draggable={reorderEnabled}
                    onDragStart={(e) => handleColumnDragStart(e, index)}
                    onDragOver={(e) => handleColumnDragOver(e, index)}
                    onDrop={(e) => handleColumnDrop(e, index)}
                    onDragEnd={handleColumnDragEnd}
                    {...(headerMenuOn(col)
                      ? {
                          tabIndex: 0,
                          'aria-haspopup': 'menu' as const,
                          'aria-expanded': contextMenu?.columnKey === col.accessorKey,
                          onKeyDown: (e: React.KeyboardEvent<HTMLTableCellElement>) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown') return;
                            e.preventDefault();
                            openHeaderMenu(e.currentTarget, col.accessorKey, true);
                          },
                        }
                      : {})}
                    onClick={(e) => {
                      if (headerMenuOn(col)) openHeaderMenu(e.currentTarget, col.accessorKey, false);
                      else if (isColumnSortable(col)) handleSort(col.accessorKey);
                    }}
                    onContextMenu={(e) => handleColumnContextMenu(e, col.accessorKey)}
                  >
                    <div className={cn(
                      "flex items-center",
                      col.align === 'right' ? 'justify-end rtl:justify-start' : 'justify-between'
                    )}>
                      <div
                        className="relative flex items-center gap-1"
                        // The header half of the drawn-size read the auto
                        // width is estimated from (objectui#11682).
                        data-auto-width-key={autoWidthKey(col)}
                      >
                        {/* objectstack#45047 — the drag handle is out of the
                            row's flow: it shows on hover over the head's own
                            start padding (12px at the least), so the label
                            starts where the column's values start and does not
                            move. */}
                        {reorderEnabled && (
                          <GripVertical className="absolute end-full top-1/2 h-4 w-3 -translate-y-1/2 opacity-0 group-hover:opacity-50 cursor-grab active:cursor-grabbing" />
                        )}
                        {col.headerIcon && (
                          <span className="text-muted-foreground shrink-0">{col.headerIcon}</span>
                        )}
                        {/* The full label on hover wherever the cell is too narrow
                            for it and the ellipsis cuts it (objectstack#29945),
                            with what the column's field is for under it. */}
                        <span className="text-xs font-medium text-muted-foreground whitespace-nowrap truncate" title={[headerText(col), describeColumn?.(col.accessorKey)].filter(Boolean).join('\n') || undefined}>{headerText(col)}</span>
                        {fieldAuthoring?.columnMarks?.[col.accessorKey]}
                        {isColumnSortable(col) && getSortIcon(col.accessorKey)}
                        {editColumnEnabled && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              fieldAuthoring!.onEditColumn!(col.accessorKey);
                            }}
                            title={fieldAuthoring!.editColumnLabel ?? 'Edit field'}
                            aria-label={fieldAuthoring!.editColumnLabel ?? 'Edit field'}
                            data-testid={`grid-edit-column-${col.accessorKey}`}
                            className="ms-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/50 opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100"
                          >
                            <Edit className="h-3 w-3" />
                          </button>
                        )}
                        {columnMenuLabel && (
                          <button
                            type="button"
                            onClick={(e) => {
                              // Not the header's own click (sort, or the host's
                              // select), and not the document listener that
                              // closes an open menu.
                              e.stopPropagation();
                              const x = startEdgeX(e.currentTarget);
                              const y = e.currentTarget.getBoundingClientRect().bottom;
                              columnMenuReturnFocusRef.current = e.currentTarget;
                              columnMenuByKeyboardRef.current = false;
                              setContextMenu((open) =>
                                open?.columnKey === col.accessorKey
                                  ? null
                                  : { x, y, columnKey: col.accessorKey },
                              );
                            }}
                            title={columnMenuLabel}
                            aria-label={columnMenuLabel}
                            aria-expanded={contextMenu?.columnKey === col.accessorKey}
                            data-testid={`grid-column-menu-${col.accessorKey}`}
                            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/70 hover:bg-muted hover:text-foreground"
                          >
                            <ChevronDown className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      {resizableColumns && col.resizable !== false && (
                        <div
                          className="absolute end-0 top-0 h-full w-1 cursor-col-resize hover:bg-primary opacity-0 hover:opacity-100 transition-opacity"
                          onMouseDown={(e) => handleResizeStart(e, col.accessorKey)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      )}
                    </div>
                  </TableHead>
                );
              })}
              {/* The label sits in the same 13px muted span every data
                  column's header label uses (objectui#11816): a bare string
                  here took the cell's larger default type. */}
              {drawRowActionsColumn && (
                <TableHead className="w-24 text-end bg-background">
                  <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">{t('common.actions')}</span>
                </TableHead>
              )}
              {addColumnEnabled && (
                <TableHead className="w-10 bg-background px-1 text-center">
                  <button
                    type="button"
                    onClick={(event) => {
                      if (fieldAuthoring!.onAddColumnFrom) fieldAuthoring!.onAddColumnFrom(event.currentTarget);
                      else fieldAuthoring!.onAddColumn!();
                    }}
                    title={fieldAuthoring!.addColumnLabel ?? 'Add field'}
                    aria-label={fieldAuthoring!.addColumnLabel ?? 'Add field'}
                    data-testid="grid-add-column"
                    data-grid-add-column=""
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody ref={tableBodyRef}>
            {/* A grouped table with any group draws its bands even when no
                group holds a row, all of them collapsed (objectui#12620). */}
            {paginatedData.length === 0 && !groupLayout?.length ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={fullRowColSpan}
                  className="h-48 text-center text-muted-foreground border-0"
                >
                  <div className="flex flex-col items-center justify-center gap-3">
                    <Search className="h-8 w-8 text-muted-foreground/50" />
                    <div className="space-y-1">
                      <p>{t('table.noResults')}</p>
                      <p className="text-xs text-muted-foreground/50">{t('table.noResultsHint')}</p>
                    </div>
                    {/* CTA slot — when the schema declares an `emptyAction`,
                        render it as an inviting follow-up instead of leaving
                        the user at a dead end. The node can be any schema node
                        (button, link, action) authored in JSON.

                        Mounted through `SchemaRenderer`, NOT by resolving the
                        registry here. `visibleWhen` is enforced once and
                        generically in `packages/react/src/SchemaRenderer.tsx`:
                        `shouldHide` tests it ahead of the hoisted `visible`
                        (objectui#5454), sets `_hidden`, and the `_hidden` early
                        return fires BEFORE the registry dispatches. The direct
                        `ComponentRegistry.get(node.type)` this replaced skipped
                        that path entirely, so an authored `visibleWhen` on an
                        `emptyAction` was accepted by the spec and then never
                        evaluated — declared-not-enforced (objectui#5926 gap 1),
                        the same class `c86185eb5` closed for
                        `record:alert`, one level down.

                        Routing to the ONE gate rather than adding a local
                        `visibleWhen` test here is the whole point: a second
                        check on this slot would be a FOURTH evaluator, which is
                        exactly the drift `page:tabs`' item-level predicate
                        already records. Same shape as the `empty` renderer's
                        `action` slot, which has always mounted its authored
                        node this way. Consequence worth stating: a node whose
                        `type` is missing or unregistered now gets the
                        platform's uniform "unknown component type" report
                        instead of rendering as silent nothing here — one
                        answer for malformed metadata, not a private one.

                        No object-only guard either (objectui#8331), ruled one
                        slot over together with the declaration: objectui#7105
                        (director seat, decision batch #69, 2026-09-07) settled
                        the identical shape on `EmptySchema.action` as RELAX THE
                        RENDERER, do not narrow the declaration. `emptyAction`
                        is declared `SchemaNode` on BOTH published faces, and a
                        `typeof === 'object'` test made this slot narrower than
                        the thing it declares: a bare string was silently
                        DROPPED instead of rendering as its own text.

                        The truthiness leg STAYS and the `&&` chain became a
                        ternary. Both are load-bearing, and together they make
                        this slot behave exactly as handing the raw node to
                        `SchemaRenderer` would - the "one answer, not a private
                        one" rule above, extended to the non-object members of
                        the union:

                        - `toRenderableSchema` is the repo's permanent bridge
                          onto `SchemaRendererProps['schema']`, which declares
                          no `number` / `boolean` (objectui#4548 ruling Q2).
                          Since objectui#8908 it is behaviour-preserving across
                          the WHOLE union: a truthy primitive becomes its text,
                          which is what the renderer's own defensive branch
                          produces, and a falsy one becomes nothing, which is
                          what the renderer's first leg produces. Until then it
                          mapped every `number` / `boolean` onto its `String`
                          form, so `0` / `false` arrived as the text "0" and
                          "false" while `SchemaRenderer` renders them as nothing
                          (pinned, objectui#4548) - and gating on truthiness is
                          what kept THIS slot out of that defect while the
                          shipped `empty` renderer, which gates on nullish,
                          printed a stray "0".
                        - So the truthiness leg no longer DECIDES the answer;
                          it reaches the same one a step earlier. It stays
                          anyway, and objectui#8908 said so rather than letting
                          it vanish as tidying: it is what makes this slot's
                          answer independent of the bridge, which is the whole
                          reason this slot survived the bridge being wrong. ⛔ Do
                          not drop it as redundant without re-measuring both
                          paths - the pins below assert the OUTCOME, and they
                          would stay green through the removal right up until
                          the bridge regressed again.
                        - The ternary replaces an `&&` chain that LEAKED: with
                          `emptyAction: 0` the chain evaluated to the number `0`
                          itself, which React renders as a stray "0" inside the
                          empty state. That is the numeric-falsy JSX trap, not a
                          decision; a ternary yields `null` instead.

                        Both legs are pinned in
                        `__tests__/data-table-empty-action-primitive-node.test.tsx`. */}
                    {schema.emptyAction ? (
                      <SchemaRenderer schema={toRenderableSchema(schema.emptyAction)} />
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              <>
                <RowsInSteps atOnce={keyboardNavigation} arrivingRef={rowsArrivingRef} more={(
                  <TableRow data-testid="data-table-rows-arriving">
                    <TableCell colSpan={fullRowColSpan} className="h-9 px-3 py-1.5 text-sm text-muted-foreground">
                      <span role="status">{t('common.loading')}</span>
                    </TableCell>
                  </TableRow>
                )} rows={bodyItems.map((item) => {
                  if (item.kind === 'band') {
                    return (
                      <TableRow
                        key={`group-band:${item.group.key}`}
                        data-testid="data-table-group-band"
                        data-group-key={item.group.key}
                        data-group-depth={item.group.depth ?? 0}
                        className="h-9 bg-muted/30 hover:bg-muted/30 border-b border-border/60"
                      >
                        <TableCell colSpan={fullRowColSpan} className="h-9 px-0 py-0">
                          {item.group.band}
                        </TableCell>
                      </TableRow>
                    );
                  }
                  if (item.kind === 'footer') {
                    return (
                      <TableRow
                        key={`group-footer:${item.group.key}`}
                        data-testid="data-table-group-footer"
                        data-group-key={item.group.key}
                        className="hover:bg-transparent border-b border-border/60"
                      >
                        <TableCell colSpan={fullRowColSpan} className="px-0 py-0">
                          {item.group.footer}
                        </TableCell>
                      </TableRow>
                    );
                  }
                  const { row, rowIndex } = item;
                  const globalIndex = (effectivePage - 1) * pageSize + rowIndex;
                  const rowId = getRowId(row, globalIndex);
                  const isSelected = selectedRowIds.has(rowId);
                  // The record's own pending edit and save state, read by its
                  // key, never by where the row sits (objectui#12310).
                  const rowKey = pendingRowKeyOf(row);
                  const rowPending = pendingChanges.get(rowKey);
                  const rowHasChanges = rowPending !== undefined;
                  const rowChanges = rowPending?.changes || {};
                  const rowCellErrors = cellErrors.get(rowKey);
                  const rowInlineStyle = rowStyle ? rowStyle(row, rowIndex) : undefined;
                  
                  return (
                    // objectstack#27545 — the row of the record a pane beside
                    // the list shows: highlighted and scrolled into view as the
                    // pane steps, by this row's own subscription, so a step
                    // re-renders two rows and never the table.
                    <ActiveListRow key={rowId} recordId={listRecordIdOf(row)}>
                    {(isActiveRecord, activeRecordRef) => (
                    <TableRow
                      ref={activeRecordRef}
                      data-active-record={isActiveRecord ? '' : undefined}
                      aria-current={isActiveRecord ? 'true' : undefined}
                      data-state={isSelected ? 'selected' : undefined}
                      className={cn(
                        // Unified row state styling — softer hover (40 vs default 50),
                        // brand-tinted selected fill, and explicit focus-visible ring
                        // for keyboard navigation. Overrides the upstream Shadcn
                        // TableRow defaults (which we cannot edit directly per
                        // No-Touch-Zone policy).
                        "bg-background border-b border-border/60 group/row transition-colors",
                        // The row's tint, as its sticky cells read it
                        // (`STICKY_ROW_TINT`): none unless `rowClassName`
                        // sets one, and suspended under hover and selection.
                        "[--os-row-tint:transparent] hover:[--os-row-tint:transparent] data-[state=selected]:[--os-row-tint:transparent]",
                        "hover:bg-muted/40",
                        "data-[state=selected]:bg-primary/5 data-[state=selected]:hover:bg-primary/10",
                        // The open record's row, frozen cells included.
                        "data-[active-record]:bg-primary/10 data-[active-record]:[--os-row-tint:color-mix(in_oklab,var(--color-primary)_10%,transparent)]",
                        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                        !selectFirst && schema.onRowClick && "cursor-pointer",
                        // objectstack#35685 — the select-first model marks the cell, never the row.
                        rowSurfaceText(rowInlineStyle),
                        rowClassName && rowClassName(row, rowIndex)
                      )}
                      style={rowInlineStyle}
                      // objectstack#28434 — the row context menu: a
                      // right-click, the context-menu key or Shift+F10 on a
                      // focused row (see `openRowContextMenu`).
                      onPointerDown={(e) => { rowPointerTypeRef.current = e.pointerType; }}
                      onContextMenu={(e) => openRowContextMenu(e, row, isSelected)}
                      onKeyDown={(e) => {
                        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) openRowContextMenu(e, row, isSelected);
                      }}
                      onClick={(e) => {
                        // objectui#13188 — a drag that selected text in the
                        // row is a copy gesture, not an open.
                        if (schema.onRowClick && !e.defaultPrevented && !hasTextSelectionIn(e.currentTarget)) {
                           // Heuristic to avoid triggering on interactive elements if they didn't stop propagation.
                           // Note: Radix overlays (DropdownMenu, Popover, Dialog, etc.) render their content in a
                           // Portal but React events still bubble up through the virtual tree to this row. So we
                           // must also ignore menu/dialog/listbox/option/tab targets, otherwise a click on a
                           // dropdown "Edit" item would navigate to the record detail.
                           const target = e.target as HTMLElement;
                           if (
                             // objectui#13016 — the leading cell is the selection's hit area
                             // (see its own handler below): a click that
                             // misses the small checkbox there selects the
                             // row, never opens the record.
                             target.closest('[data-slot="row-leading-cell"]') ||
                             target.closest('button') ||
                             target.closest('a') ||
                             target.closest('input, select, textarea, label') ||
                             target.closest('[role="checkbox"]') ||
                             target.closest('[role="menu"]') ||
                             target.closest('[role="menuitem"]') ||
                             target.closest('[role="menuitemcheckbox"]') ||
                             target.closest('[role="menuitemradio"]') ||
                             // A dialog the click came FROM, portalled above
                             // this row — never the dialog the table itself
                             // sits in: a related list inside a record drawer
                             // opens its rows like any other (objectstack#26679).
                             portalledFrom(target, e.currentTarget, '[role="dialog"]') ||
                             portalledFrom(target, e.currentTarget, '[role="alertdialog"]') ||
                             target.closest('[role="listbox"]') ||
                             target.closest('[role="option"]') ||
                             target.closest('[role="tab"]') ||
                             target.closest('[data-radix-popper-content-wrapper]')
                           ) {
                             return;
                           }
                           // objectui#9462 — the DOM event goes with the row.
                           // `ObjectGrid` and `ListView` put the navigation
                           // hook's own `handleClick` on this slot, and that
                           // hook reads `metaKey` / `ctrlKey` / `button` off a
                           // second argument to decide "open in a new tab".
                           // Calling with one argument dropped the payload
                           // here, so Cmd/Ctrl/middle-click reached no host
                           // handler and degraded to an ordinary navigation.
                           schema.onRowClick(row, e);
                        }
                      }}
                    >
                      {selectable && (
                        <TableCell
                          data-slot="row-leading-cell"
                          // objectui#13016 — the whole cell toggles the row, not the 16px box
                          // alone: on a tall row the box is a small target
                          // and a near miss used to open the record. The
                          // checkbox itself handles its own clicks.
                          onClickCapture={(e) => { shiftSelectRef.current = e.shiftKey; }}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('[role="checkbox"]')) return;
                            // Shift+click on a cell would also extend the
                            // browser's text selection across the rows.
                            if (e.shiftKey) window.getSelection?.()?.removeAllRanges();
                            handleSelectRow(rowId, !isSelected, rowIndex);
                          }}
                          className={cn(cellClassName, LEADING_CELL_WIDTH, "relative cursor-pointer", showRowNumbers ? "px-0 text-center" : LEADING_CELL_INSET, frozenColumns > 0 && ["sticky start-0 z-10 bg-background", STICKY_ROW_TINT])}
                        >
                          {/* objectui#12423 — the leading cell (see
                              `leadingCellCount`). With row numbers on: the row
                              number by default, the checkbox on hover /
                              focus-within / a coarse pointer, and on every row
                              while any is selected; hidden by OPACITY only, so
                              it stays in the tab order and reachable by
                              assistive tech. Without them (the default,
                              objectstack#35663): the checkbox, always shown. */}
                          {showRowNumbers && (
                            <span
                              data-slot="row-number"
                              aria-hidden={selectionActive || undefined}
                              className={cn(
                                "text-xs text-muted-foreground tabular-nums select-none",
                                selectionActive
                                  ? "invisible"
                                  : "group-hover/row:invisible group-focus-within/row:invisible pointer-coarse:invisible",
                              )}
                            >
                              {globalIndex + 1}
                            </span>
                          )}
                          <span
                            data-slot="row-select"
                            className={cn(
                              "flex items-center transition-opacity",
                              showRowNumbers && "absolute inset-0 justify-center",
                              // objectstack#35663 — the swap is row numbers'
                              // alone: without them the checkbox is always shown.
                              showRowNumbers && !selectionActive
                                && "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:opacity-100",
                            )}
                          >
                            {/* A checkbox drawn alone in its cell has no label of its
                                own; the name is the action, as the header's is
                                (objectui#11690). */}
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={(checked) => handleSelectRow(rowId, checked as boolean, rowIndex)}
                              aria-label={t('table.selectRow')}
                            />
                          </span>
                        </TableCell>
                      )}
                      {showRowNumbers && !selectable && (
                        <TableCell className={cn("text-center relative", cellClassName, LEADING_CELL_WIDTH, frozenColumns > 0 && ["sticky start-0 z-10 bg-background", STICKY_ROW_TINT])}>
                          <span className={cn("text-xs text-muted-foreground tabular-nums select-none", !selectable && schema.onRowClick && "group-hover/row:invisible")}>
                            {globalIndex + 1}
                          </span>
                          {!selectable && schema.onRowClick && (
                            <button
                              type="button"
                              className="absolute inset-0 hidden group-hover/row:flex items-center justify-center gap-0.5 text-xs font-medium text-primary hover:text-primary/80"
                              data-testid="row-expand-button"
                              onClick={(e) => {
                                e.stopPropagation();
                                // objectui#9462 — same forward as the row's own
                                // handler above. `e` was already bound here for
                                // `stopPropagation`, so the payload was in
                                // scope on this line and still was not handed
                                // on: the hover "open record" affordance
                                // answered a Cmd/Ctrl-click exactly like a
                                // plain one.
                                schema.onRowClick?.(row, e);
                              }}
                              title={t('table.openRecord')}
                            >
                              <span>{t('table.open')}</span>
                              <ChevronRight className="h-3 w-3 rtl:rotate-180" />
                            </button>
                          )}
                        </TableCell>
                      )}
                      {columns.map((col, colIndex) => {
                        const isFit = col.fitContent === true
                          && !columnWidths[col.accessorKey] && !col.width;
                        // objectui#6650 (maintainer ruling 2026-09-02, Option B).
                        // `TableColumn.wrap` — the authored `ListColumn.wrap`
                        // that `@objectstack/spec` declares and describes to
                        // authors as "Allow text wrapping" — turns this cell's
                        // one-line clamp OFF: the body renders
                        // `whitespace-normal break-words` in place of
                        // `truncate`. Absent or `false` renders exactly what
                        // shipped before.
                        //
                        // ⭐ PRECEDENCE, and it is a decision this card was
                        // told to make and pin: `fitContent` WINS. The two keys
                        // do not compose. A fit cell is `width:1%` with
                        // `minWidth`/`maxWidth` left undefined (see the style
                        // object below), so the auto table layout sizes that
                        // column from its content alone: `whitespace-nowrap`
                        // makes the content's min-content width equal its
                        // max-content width — one line — and dropping nowrap
                        // drops min-content back to the longest WORD. Honouring
                        // `wrap` on a fit column therefore does not wrap it, it
                        // COLLAPSES it.
                        //
                        // Measured (Chromium 1194, this cell shape reproduced
                        // exactly — 900px container, auto layout, sibling
                        // column at 400px; harness and numbers in the PR body):
                        // the fit cell is 463.9px wide on ONE line with nowrap
                        // and 70.9px wide over TEN lines without it — 6.5x
                        // narrower and 5.9x taller. That is not the affordance
                        // the author asked for by either key.
                        //
                        // ⚠️ Note what the same measurement does NOT show:
                        // the shipped fit producer — `ObjectGrid`'s injected
                        // `_actions` column — measures identically both ways
                        // (179px), because `RowActionMenu` carries its own
                        // `whitespace-nowrap` on a nowrap flex row. So the
                        // collapse is not a risk to that column; it is what a
                        // TEXT column authored with both keys would get, and
                        // that is the case this branch refuses.
                        const isWrap = col.wrap === true && !isFit;
                        const pinnedRightOffset = isPinnedRightColumn(col) ? measuredStickyRights?.[col.accessorKey] : undefined;
                        const columnWidth = isFit
                          ? '1%'
                          : resolvedColumnWidth(col);
                        const originalValue = columnValueOf(row, col);
                        const hasPendingChange = rowChanges[col.accessorKey] !== undefined;
                        const cellValue = hasPendingChange ? rowChanges[col.accessorKey] : originalValue;
                        const isEditing = editingCell !== null && editingCell.rowKey === rowKey && editingCell.columnKey === col.accessorKey;
                        // objectstack#36023 — a picker's panel opens under the cell, which keeps its value drawn.
                        const editsBelow = isEditing && editorBelow;
                        // The reason the last refusal gave for THIS cell, if it
                        // named it (objectstack-ai/objectstack#27520).
                        const cellError = rowCellErrors?.[col.accessorKey];
                        // A masked column reads as NOT editable here too
                        // (objectui#10583), so its cell neither shows the
                        // edit cursor nor swallows the row's click —
                        // `startEdit` would refuse it anyway. Nor is a row
                        // the host's per-row verdict refuses (objectstack#27365).
                        const isEditable = editable && col.editable !== false && !col.masked && rowMayEdit(row);
                        const isFrozen = frozenColumns > 0 && colIndex < frozenColumns;
                        // objectstack#35684 — the selected cell of the select-first model.
                        const isSelectedCell = selectFirst && selectedPos?.rowIndex === rowIndex && selectedPos.colIndex === colIndex;
                        const showsPreview = isSelectedCell && !isEditing && previewKey === `${rowIndex}:${colIndex}`;
                        // objectstack#35689 — a read-only cell says so to assistive tech, in the
                        // grid only, from the table's own facts. The selected cell (the one a
                        // reader moves to) adds the host's, asked when it became selected
                        // (`selectedHostReadOnly`: `describeCell` is not asked per render).
                        const cellReadOnly = keyboardNavigation
                          && (!isEditable || (isSelectedCell && selectedHostReadOnly !== null
                            && selectedHostReadOnly.row === row && selectedHostReadOnly.columnKey === col.accessorKey));
                        // What the cell draws; the preview layer draws the same, unclipped.
                        const drawCell = (): React.ReactNode => (typeof col.cell === 'function'
                          ? col.cell(cellValue, row)
                          : (cellValue != null && typeof cellValue === 'object' ? String(cellValue) : formatCellValue(cellValue) as any));
                        const frozenOffset = isFrozen
                          ? measuredStickyLefts?.[leadingCellCount + colIndex]
                            ?? columns.slice(0, colIndex).reduce((sum, c, i) => {
                              if (i < frozenColumns) {
                                const w = resolvedColumnWidth(c);
                                return sum + (typeof w === 'number' ? w : w ? parseInt(String(w), 10) || 150 : 150);
                              }
                              return sum;
                            }, leadingCellCount * 40)
                          : undefined;
                        
                        return (
                          <TableCell 
                            key={colIndex} 
                            className={cn(
                              col.cellClassName,
                              fieldAuthoring?.columnMarks?.[col.accessorKey] && fieldAuthoring.markedColumnClassName,
                              // Figures line up digit under digit (objectstack#35548).
                              col.align === 'right' && 'text-right tabular-nums',
                              col.align === 'center' && 'text-center',
                              // `fitContent` cells must not clip their inline
                              // content (row-action buttons); every other column
                              // keeps overflow-hidden for truncation.
                              isFit ? 'whitespace-nowrap' : 'overflow-hidden',
                              // objectstack#36023 — the selected cell's frame is a child
                              // (below), not the cell's outline: an outline paints over a
                              // frozen column the cell has scrolled under. A cell the
                              // reader deselected with Esc keeps the focus with no ring.
                              selectFirst && "outline-none",
                              selectFirst && !isFrozen && "relative",
                              // objectstack#36015 — a single click selects, and Ctrl/Cmd+C copies
                              // the selected cell, so the copy buttons a value draws are not drawn.
                              selectFirst && "group/cell [&_[data-cell-copy]]:hidden",
                              cellError !== undefined && "ring-2 ring-inset ring-destructive",
                              isFrozen && ['sticky z-10 bg-background', STICKY_ROW_TINT],
                              isFrozen && colIndex === frozenColumns - 1 && scrolledX && FROZEN_EDGE_SHADOW,
                              // objectstack#35688 — the cell under an open layer paints above
                              // the sticky header and the frozen columns.
                              (isEditing || showsPreview) && !isFrozen && 'relative',
                              (isEditing || showsPreview) && CELL_OVERLAY_HOST_CLASS,
                            )}
                            style={{
                              width: columnWidth,
                              // fit columns hug content: a `1%` width with no
                              // max clamp lets the cell grow to its buttons and
                              // other auto columns absorb the remaining space.
                              minWidth: isFit ? undefined : columnWidth,
                              maxWidth: isFit ? undefined : columnWidth,
                              ...longTextStyles[col.accessorKey],
                              ...(isFrozen && { insetInlineStart: frozenOffset }),
                              // Stacked right pins (objectui#11682): the
                              // header cell's offset, so each body cell sticks
                              // where its column does.
                              ...(pinnedRightOffset ? { insetInlineEnd: pinnedRightOffset } : {}),
                            }}
                            onClickCapture={selectFirst ? (e) => {
                              // objectstack#36015 — a plain click on a link, a referenced
                              // record's chip or an image the cell draws selects the cell and
                              // opens nothing. A modifier click opens it as it always did.
                              if (isEditing || followingOpenerRef.current || isTouchPress(e)) return;
                              if (cellOpenerAt(e.target, e.currentTarget) === null) return;
                              if (e.metaKey || e.ctrlKey || e.altKey || e.button !== 0) return;
                              if (e.shiftKey && (!selectedPos || editingCell)) return;
                              e.preventDefault();
                              e.stopPropagation();
                              if (e.shiftKey) {
                                // objectstack#45404 — it selects up to here, as `onClick` does.
                                range.extendTo(rowIndex, colIndex);
                                focusSelectionRef.current = true;
                                return;
                              }
                              selectCell(rowIndex, colIndex);
                              // A reference cell's chip opens its record in place: the
                              // list's side drawer, with the list and its selection kept.
                              // A double-click's second click opens it no second time.
                              const chip = isReferenceColumn(col) && e.detail <= 1 ? recordChipAt(e.target, e.currentTarget) : null;
                              if (chip && referenceCells) referenceCells.openRecord(chip.objectName, chip.recordId);
                            } : undefined}
                            onMouseDown={selectFirst ? (e) => {
                              // The double-click is the edit gesture here, so its second
                              // press does not select the word under the pointer.
                              if (e.detail > 1 && !isEditing && !isCellWidgetTarget(e.target, e.currentTarget)) e.preventDefault();
                              // objectstack#45404 — a press on the cell, a link or a chip in it
                              // included, may become a drag over a range; a widget keeps its own.
                              if (e.button !== 0 || isEditing || isTouchPress(e) || isCellWidgetTarget(e.target, e.currentTarget)) return;
                              if (e.shiftKey) e.preventDefault();
                              else if (!e.metaKey && !e.ctrlKey && !e.altKey) range.press(e, rowIndex, colIndex);
                            } : undefined}
                            onDoubleClick={(e) => {
                              if (selectFirst) {
                                // objectstack#35684 — a double-click on the cell (not on a
                                // link it draws) edits; a two-state cell already flipped on
                                // the second click. A touch never edits in place. A word the
                                // browser selected on the way is not a text selection.
                                if (isEditing || isTouchPress(e) || isCellWidgetTarget(e.target, e.currentTarget)) return;
                                // objectstack#36015 — the first click on a reference chip opened
                                // its record; the second does not also edit the cell.
                                if (isReferenceColumn(col) && recordChipAt(e.target, e.currentTarget) !== null) return;
                                window.getSelection?.()?.removeAllRanges();
                                e.stopPropagation();
                                if (!togglesCell(row, col)) attemptEdit(rowIndex, colIndex);
                              }
                              // objectstack#35827 — a table without the select-first model
                              // never edits, so a double-click there is the row's.
                            }}
                            onClick={(e) => {
                              if (selectFirst) {
                                // objectstack#35684 — a click SELECTS the cell; it neither
                                // edits nor opens the record. A link or button the cell
                                // draws keeps its own click, and a touch tap still opens
                                // the record through the row.
                                if (isTouchPress(e) || isCellWidgetTarget(e.target, e.currentTarget)) return;
                                e.stopPropagation();
                                if (isEditing) return;
                                if (e.shiftKey && selectedPos && !editingCell) {
                                  // objectstack#45404 — Shift+click selects from the selected cell to this one.
                                  range.extendTo(rowIndex, colIndex);
                                  focusSelectionRef.current = true;
                                  return;
                                }
                                const wasSelected = isSelectedCell && !range.rect;
                                selectCell(rowIndex, colIndex);
                                if (wasSelected && togglesCell(row, col)) toggleCell(rowIndex, colIndex);
                                // objectstack#36023 — on a rating already selected, the star
                                // clicked is the rating; the first click only selected it.
                                const star = wasSelected && starsOf(row, col) !== null
                                  ? (e.target as Element).closest?.('[data-rating-star]')
                                  : null;
                                if (star) setStars(rowIndex, colIndex, Number(star.getAttribute('data-rating-star')));
                              }
                            }}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, colIndex, col.accessorKey)}
                            // objectui#11068 — one roving Tab stop across the
                            // data cells when `keyboardNavigation` is on (see
                            // `handleCellKeyDown`); every cell its own stop when
                            // it is off, exactly as before. The address and the
                            // focus tracking exist only in the first case.
                            tabIndex={keyboardNavigation ? (rowIndex === rovingRowIndex && colIndex === rovingColIndex && !isSelectedCell ? 0 : -1) : 0}
                            data-grid-cell={keyboardNavigation ? `${rowIndex}:${colIndex}` : undefined}
                            // objectstack#36290 — which column a context menu opened on.
                            data-cell-column={col.accessorKey}
                            onFocus={keyboardNavigation ? () => rove(rowIndex, colIndex) : undefined}
                            aria-invalid={cellError !== undefined || undefined}
                            // objectstack#28434 — a cell in edit mode keeps the
                            // browser's context menu (`keepsBrowserContextMenu`).
                            data-editing-cell={isEditing ? '' : undefined}
                            data-selected-cell={isSelectedCell ? '' : undefined}
                            aria-selected={selectFirst ? isSelectedCell || range.holds(rowIndex, colIndex) : undefined}
                            aria-readonly={cellReadOnly || undefined}
                            data-cell-error={cellError}
                            title={cellError}
                          >
                            {isSelectedCell && (
                              // A frame that moves no layout, drawn under the frozen
                              // columns like the rest of the cell.
                              <span
                                aria-hidden
                                data-slot="cell-selection-frame"
                                className="pointer-events-none absolute inset-0 z-[1] border-2 border-primary"
                              />
                            )}
                            {range.rect && range.holds(rowIndex, colIndex) && (
                              <CellRangeLayer rect={range.rect} rowIndex={rowIndex} colIndex={colIndex} anchor={isSelectedCell} />
                            )}
                            {selectFirst && !isEditing && !cellSaveStates.get(rowKey)?.[col.accessorKey] && range.markOf(rowKey, col.accessorKey) !== undefined && (
                              <CellRangeMark reason={range.markOf(rowKey, col.accessorKey)!} />
                            )}
                            {isSelectedCell && !isEditing && (
                              <input
                                data-slot="cell-type-catcher"
                                // The selected cell's focus (see `selectedCell`).
                                type="text"
                                defaultValue=""
                                autoComplete="off"
                                spellCheck={false}
                                aria-label={typeof col.header === 'string' ? col.header : col.accessorKey}
                                // The focus a reader lands on, so it says read-only too.
                                aria-readonly={cellReadOnly || undefined}
                                className={cn(
                                  "absolute inset-0 h-full w-full min-w-0 border-0 bg-transparent px-3 py-0 text-transparent caret-transparent outline-none pointer-events-none",
                                  // An open composition is drawn over the cell, so its
                                  // text shows where it is typed.
                                  composing && "z-20 bg-background text-foreground caret-current",
                                )}
                                onCompositionStart={() => {
                                  composingRef.current = true;
                                  setComposing(true);
                                  setCellNotice(null);
                                }}
                                onCompositionEnd={(e) => {
                                  composingRef.current = false;
                                  setComposing(false);
                                  const text = e.currentTarget.value;
                                  e.currentTarget.value = '';
                                  typeIntoCell(rowIndex, colIndex, text);
                                }}
                                onChange={(e) => {
                                  if (composingRef.current || (e.nativeEvent as InputEvent).isComposing) return;
                                  const text = e.currentTarget.value;
                                  e.currentTarget.value = '';
                                  typeIntoCell(rowIndex, colIndex, text);
                                }}
                                onPaste={(e) => {
                                  e.preventDefault();
                                  pasteTable(rowIndex, colIndex, pastedTable(e.clipboardData), e.clipboardData?.getData('text/plain') ?? '');
                                }}
                              />
                            )}
                            {isSelectedCell && !isEditing && !isReferenceColumn(col) && (
                              <CellOpenButton label={t('table.open')} onOpen={openCellOpener} />
                            )}
                            {selectFirst && !isEditing && isReferenceColumn(col) && (
                              // objectstack#36015 — a reference cell's chip opens its record,
                              // so the open button's place holds the edit button.
                              <CellEditButton
                                label={t('table.edit')}
                                selected={isSelectedCell}
                                editable={() => readOnlyReasonOf(row, col) === null}
                                onEdit={() => attemptEdit(rowIndex, colIndex)}
                              />
                            )}
                            {cellNotice?.rowIndex === rowIndex && cellNotice.colIndex === colIndex && (
                              <CellNotice text={cellNotice.text} onDismiss={() => setCellNotice(null)} />
                            )}
                            {selectFirst && !isEditing && cellError !== undefined
                              && failureNotice?.rowKey === rowKey && failureNotice?.columnKey === col.accessorKey
                              && !(cellNotice?.rowIndex === rowIndex && cellNotice.colIndex === colIndex) && (() => {
                                // objectstack#35685 — the refusal, on the cell it kept.
                                const refusal = rowRefusals.get(rowKey);
                                const lines = refusal && cellError === refusal.lines.join(' ') ? refusal.lines : [cellError];
                                return (
                                  <CellSaveFailure
                                    lines={lines}
                                    title={t('table.saveFailed')}
                                    notExecuted={refusal?.notExecuted}
                                    openRecordLabel={t('table.openRecordToFinish')}
                                    // The row's own record, whatever a press on the row opens (`onRowOpen`).
                                    onOpenRecord={refusal?.needsRecord && (schema.onRowOpen ?? schema.onRowClick) ? (e) => (schema.onRowOpen ?? schema.onRowClick)?.(row, e) : undefined}
                                    onDismiss={() => setFailureNotice(null)}
                                  />
                                );
                              })()}
                            {selectFirst && !isEditing && cellSaveStates.get(rowKey)?.[col.accessorKey] && (() => {
                              // objectstack#35685 — the cell's own save state, drawn over its
                              // edge so nothing moves. The result is said by the table's live
                              // region (objectstack#35689); the mark is named, never live.
                              const state = cellSaveStates.get(rowKey)?.[col.accessorKey];
                              return (
                                <span
                                  data-slot="cell-save-state"
                                  data-state={state}
                                  role="img"
                                  aria-label={t(state === 'saving' ? 'table.cellSaving' : 'table.cellSaved')}
                                  className="pointer-events-none absolute end-1 top-1/2 -translate-y-1/2 text-muted-foreground"
                                >
                                  {state === 'saving'
                                    ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                    : <Check className="h-3 w-3 text-primary" aria-hidden="true" />}
                                </span>
                              );
                            })()}
                            {isEditing && (
                              <CellOverlay
                                kind="editor"
                                placement={editsBelow ? 'below' : 'cover'}
                                minSize={editorSeedSize}
                                // Scrolled out of sight: commit, as a click outside does; a
                                // value that cannot be committed is discarded with the editor.
                                onHidden={() => { flushInjectedEditor(); if (!saveEditRef.current(true)) exitEdit(true); }}
                              >
                                {/* The per-type floor rides an inner box: on the layer's own
                                    class it would replace the layer's cell-width floor. */}
                                <div className={typeof schema.renderCellEditor === 'function' ? undefined : builtInEditorWidthClass(col.type)}>{(() => {
                                // Type-aware inline editor. `col.type` is forwarded
                                // from a producer's column inference, folded onto the
                                // DECLARED vocabulary at that producer's emit seam
                                // (`fc62bb490`). This used to be
                                // `(col as any).type as string | undefined` — a cast that
                                // existed only because the values arriving were not the
                                // values `TableColumn` declares. They are now, so the read
                                // is typed and the switch below can only branch on
                                // spellings the interface actually publishes.
                                const editType: TableColumnType | undefined = col.type;

                                // Host-injected editor: a higher layer (ObjectGrid) renders
                                // the dedicated @object-ui/fields widget for this field's
                                // type — the SAME control the form uses — so we don't
                                // re-implement select/boolean/etc. down here in the
                                // (fields-free) component layer. Returning null means "no
                                // widget for this type" → fall through to the built-ins.
                                //
                                // This used to be `(schema as any).renderCellEditor as
                                // (…) => React.ReactNode` — a cast that existed for one
                                // reason only: `DataTableSchema` did not declare the key
                                // this renderer has always read, so the read had to
                                // re-state the contract locally and the schema had to be
                                // opened up to let it. `bf97b98c8` declared it (the
                                // 2026-08-30 ruling), so the read is typed at its source
                                // and the ctx shape below is checked against the
                                // declaration instead of asserted against nothing.
                                const injectEditor = schema.renderCellEditor;
                                if (typeof injectEditor === 'function') {
                                  const node = injectEditor({
                                    column: col,
                                    row,
                                    // The persisted row with this row's staged,
                                    // unsaved edits merged over it (objectui#7188);
                                    // the SAME object as `row` when nothing is
                                    // staged, so `row === pendingRow` reads as
                                    // "clean" on the host side.
                                    pendingRow: rowHasChanges ? pendingRows.of(row, rowKey) : row,
                                    value: editValue,
                                    stage: stageEdit,
                                    // objectstack#35688 — a pick that commits hands the
                                    // focus back to the selected cell, as Enter does.
                                    commit: (v?: any) => {
                                      focusSelectionRef.current = true;
                                      if (!saveEdit(true, v)) focusSelectionRef.current = false;
                                    },
                                    cancel: cancelEdit,
                                  });
                                  if (node != null) {
                                    // Wrap the injected widget so it gains the
                                    // exit-edit-mode affordances the built-in
                                    // editors have: Enter commits, Escape cancels,
                                    // and — via `injectedEditorElRef` + the
                                    // document pointerdown listener above — a
                                    // click-outside commits (objectui#2321).
                                    // Keydowns bubbling up through a React portal
                                    // from the widget's own popover (e.g. a lookup
                                    // search box) carry a target OUTSIDE this
                                    // wrapper, so the `contains` guard ignores them
                                    // — Enter/Escape there drive the popover, not
                                    // the cell. Enter commits only from a single-
                                    // line `<input>` (text/number/date/…); on a
                                    // picker's `<button>` trigger or a multi-line
                                    // textarea it's left alone so Enter opens the
                                    // dropdown / inserts a newline as usual.
                                    //
                                    // An editor opens only in the select-first
                                    // model (`startEdit` refuses a table that is
                                    // not `editable`, and `editable` needs that
                                    // model), so its keys are always the model's.
                                    return (
                                      <div
                                        ref={(n) => { injectedEditorElRef.current = n; }}
                                        className="w-full"
                                        onKeyDown={(e) => {
                                          if (!e.currentTarget.contains(e.target as Node)) return;
                                          // The input method's keys (objectstack#35687).
                                          if (isImeKey(e)) return;
                                          const tag = (e.target as HTMLElement).tagName;
                                          // The select-first model (objectstack#35687): in a
                                          // multi-line editor Ctrl/Cmd+Enter commits, and Tab
                                          // commits and moves.
                                          const commits = (e.key === 'Enter' && (tag === 'INPUT'
                                            || (tag === 'TEXTAREA' && (e.ctrlKey || e.metaKey))))
                                            || e.key === 'Tab';
                                          if (commits) {
                                            e.preventDefault();
                                            // A commit-on-blur widget stages
                                            // on this blur (objectui#12664).
                                            flushInjectedEditor();
                                            if (saveEdit(true)) commitMoves(e);
                                          } else if (e.key === 'Escape') {
                                            e.preventDefault();
                                            focusSelectionRef.current = true;
                                            exitEdit(true);
                                          }
                                        }}
                                      >
                                        {node}
                                      </div>
                                    );
                                  }
                                }

                                if (editType === 'date' || editType === 'datetime') {
                                  const isDateTime = editType === 'datetime';
                                  // A stored value written on a day that does not
                                  // exist (objectui#10625): the control can paint it
                                  // only blank, so it gets `""`, is marked invalid,
                                  // and the stored string is NAMED beside it —
                                  // `DateField` / `DateTimeField`'s face. Nothing
                                  // changes until the user picks a new value: an
                                  // Enter with no edit stages the stored string as
                                  // it was, never a rolled day.
                                  const impossible = isImpossibleStoredDay(editValue);
                                  const control = (
                                    <Input
                                      ref={editInputRef}
                                      type={isDateTime ? 'datetime-local' : 'date'}
                                      value={
                                        impossible
                                          ? ''
                                          : isDateTime
                                            ? toDateTimeInputValue(editValue)
                                            : toDateInputValue(editValue)
                                      }
                                      // `date` stores the control's plain yyyy-MM-dd;
                                      // `datetime` stores ISO, read back on the same
                                      // basis the control was written on.
                                      onChange={(e) =>
                                        setEditValue(
                                          isDateTime ? fromDateTimeInputValue(e.target.value) : e.target.value,
                                        )
                                      }
                                      onKeyDown={handleEditKeyDown}
                                      onBlur={handleEditBlur}
                                      aria-invalid={impossible || undefined}
                                      aria-describedby={impossible ? impossibleDayNoticeId : undefined}
                                      className="h-8 px-2 py-1"
                                    />
                                  );
                                  if (!impossible) return control;
                                  return (
                                    <div className="space-y-1">
                                      {control}
                                      <p
                                        id={impossibleDayNoticeId}
                                        className="text-xs text-destructive"
                                        data-testid={isDateTime ? 'datetime-impossible-day' : 'date-impossible-day'}
                                      >
                                        {isDateTime
                                          ? t('fields.dateTime.impossibleDay', { value: String(editValue) })
                                          : t('fields.date.impossibleDay', { value: String(editValue) })}
                                      </p>
                                    </div>
                                  );
                                }

                                if (editType && NUMERIC_EDIT_TYPES.has(editType)) {
                                  return (
                                    <div data-in-cell-face="input">
                                      <Input
                                        ref={editInputRef}
                                        type="number"
                                        value={editValue ?? ''}
                                        onChange={(e) => setEditValue(e.target.value)}
                                        onKeyDown={handleEditKeyDown}
                                        onBlur={handleEditBlur}
                                        data-in-cell-input=""
                                        className={cn(BUILT_IN_FLAT_INPUT_CLASS, 'text-right tabular-nums')}
                                      />
                                    </div>
                                  );
                                }

                                // Select / boolean / multi-select / etc. are NOT hand-rolled
                                // here — the host (ObjectGrid) provides them via
                                // `renderCellEditor` using the dedicated @object-ui/fields
                                // widgets, so they exactly match the form's controls.

                                // Object/array values (e.g. an expanded reference like
                                // `{ id, name }`) have no safe free-text editor: a plain
                                // <input> renders them as "[object Object]", and blur
                                // auto-saves (saveEdit) would clobber the object with that
                                // string. Show the coerced label read-only and cancel (not
                                // save) on blur so the value is never corrupted — such
                                // fields are edited from the record form / a dedicated picker.
                                if (editValue != null && typeof editValue === 'object') {
                                  return (
                                    <Input
                                      ref={editInputRef}
                                      value={safeObjectLabel(editValue)}
                                      readOnly
                                      onKeyDown={handleEditKeyDown}
                                      onBlur={cancelEdit}
                                      className="h-8 px-2 py-1 text-muted-foreground cursor-default"
                                      title={safeObjectLabel(editValue)}
                                    />
                                  );
                                }

                                // Fallback: plain text input (when no host editor matched and
                                // the type isn't date/datetime/number).
                                return (
                                  <div data-in-cell-face="input">
                                    <Input
                                      ref={editInputRef}
                                      value={editValue}
                                      onChange={(e) => setEditValue(e.target.value)}
                                      onKeyDown={handleEditKeyDown}
                                      onBlur={handleEditBlur}
                                      data-in-cell-input=""
                                      className={BUILT_IN_FLAT_INPUT_CLASS}
                                    />
                                  </div>
                                );
                              })()}</div>
                                {editRefusal && editRefusal.text !== '' && isUnchangedCellValue(editValue, editRefusal.value) && (
                                  // objectstack#36023 — why the value was not saved, under the input.
                                  <p role="alert" data-testid="cell-edit-refusal" className="px-2 py-1 text-xs text-destructive">
                                    {editRefusal.text}
                                  </p>
                                )}
                              </CellOverlay>
                            )}
                            {(!isEditing || editsBelow) && (
                              <div
                                className={
                                  isFit
                                    ? 'w-full whitespace-nowrap'
                                    : isWrap
                                      ? 'w-full whitespace-normal break-words'
                                      : clampsLongText(col, longTextKeys)
                                        ? LONG_TEXT_CELL_CLASS
                                        : 'truncate w-full'
                                }
                                // No hint on a MASKED column (objectui#10583) or a
                                // FOREIGN-KEY one (objectui#13377), nor on a fit
                                // cell, whose content is buttons.
                                onMouseEnter={!isFit && !col.masked && !col.foreignKey ? showCellHint : undefined}
                                onMouseLeave={clearCellHint}
                                // The cell half of the drawn-size read the
                                // auto width is estimated from (objectui#11682).
                                data-auto-width-key={autoWidthKey(col)}
                                data-slot="cell-display"
                              >
                                {drawCell()}
                              </div>
                            )}
                            {showsPreview && (
                              // objectstack#35688 — the whole content of a cut-off cell, in place.
                              <CellOverlay kind="preview" onHidden={() => setPreviewKey(null)}>
                                {drawCell()}
                              </CellOverlay>
                            )}
                          </TableCell>
                        );
                      })}
                      {drawRowActionsColumn && (
                        <TableCell className={cn("text-end", cellClassName)}>
                          <div className="flex items-center justify-end gap-1">
                            {/* Trigger + menu, or nothing when this row's
                                predicates leave no item to show (#3562). */}
                            <DataTableRowActionsMenu schema={schema} row={row} t={t} />
                          </div>
                        </TableCell>
                      )}
                      {addColumnEnabled && <TableCell aria-hidden className="w-10" />}
                    </TableRow>
                    )}
                    </ActiveListRow>
                  );
                })} />
                {/* Add record row (Airtable-style) */}
                {showAddRow && (
                  <TableRow
                    className="hover:bg-muted/30 cursor-pointer border-b border-border"
                    data-testid="add-record-row"
                    onClick={() => schema.onAddRecord?.()}
                  >
                    <TableCell
                      colSpan={fullRowColSpan}
                      className="h-9 px-3 py-1.5"
                    >
                      <span className="flex items-center gap-1.5 text-muted-foreground text-sm hover:text-foreground transition-colors">
                        <Plus className="h-3.5 w-3.5" />
                        {t('table.addRecord')}
                      </span>
                    </TableCell>
                  </TableRow>
                )}
                {/* Filler rows intentionally removed: they create visible
                 * bordered empty bands on incomplete pages, making the table
                 * look broken. The scroll container's flex-1 min-h-0 handles
                 * height stability instead. */}
              </>
            )}
            {/* objectstack#35678 — the room kept after the last row while a
                bar floats over the bottom of the scroll box: the last row
                scrolls clear of it. Not a row anyone reads. */}
            {floatingBar != null && (
              <tr aria-hidden="true" className="h-16 border-0 hover:bg-transparent" data-testid="data-table-floating-bar-room">
                <td colSpan={fullRowColSpan} className="p-0" />
              </tr>
            )}
          </TableBody>
          {/* The summary row (objectstack#35548): the table's own last row,
              held at the bottom of the scroll box, each figure in its
              column's cell — so it lines up with its column at any width and
              scrolls sideways with it; a frozen column's cell stays frozen. */}
          {/* objectstack#37028 — the lead (the record count) sits on the list
              page's one left edge, 16px in like the select-all box
              (objectstack#35663): where a leading cell is drawn, the first
              column's cell spans it and starts at that cell's inset, so the
              first column's figure still ends at its column's right edge.
              Both are frozen or neither (`frozenColumns > 0` freezes the
              leading cell and the first column), so the span keeps the
              `start-0` the leading cell had. */}
          {summaryRow && (() => {
            const leadSpansLeading = leadingCellCount > 0
              && summaryRow.lead != null
              && columns.length > 0
              && !isPinnedRightColumn(columns[0]);
            return (
            <tfoot className="sticky bottom-0 z-10 bg-background" data-testid="data-table-summary-row">
              <TableRow className="border-t border-b-0 hover:bg-transparent">
                {leadingCellCount > 0 && !leadSpansLeading && (
                  <TableCell className={cn(LEADING_CELL_WIDTH, "h-8 py-0 bg-background", frozenColumns > 0 && "sticky start-0 z-20")} />
                )}
                {columns.map((col, colIndex) => {
                  const isFrozen = frozenColumns > 0 && colIndex < frozenColumns;
                  const isPinnedRight = isPinnedRightColumn(col);
                  const pinnedRightOffset = isPinnedRight ? measuredStickyRights?.[col.accessorKey] : undefined;
                  const figure = summaryRow.cells[col.accessorKey];
                  const lead = colIndex === 0 ? summaryRow.lead : undefined;
                  const spansLeading = colIndex === 0 && leadSpansLeading;
                  return (
                    <TableCell
                      key={col.accessorKey}
                      colSpan={spansLeading ? leadingCellCount + 1 : undefined}
                      data-column-key={col.accessorKey}
                      data-testid={figure != null ? `data-table-summary-${col.accessorKey}` : undefined}
                      className={cn(
                        "h-8 px-3 py-0 whitespace-nowrap text-xs font-medium text-muted-foreground tabular-nums bg-background",
                        col.align === 'right' && 'text-right',
                        col.align === 'center' && 'text-center',
                        // After the align arms: `list-frame-geometry-35548.spec.ts`
                        // reads the base class and the right-aligned arm as adjacent lines.
                        spansLeading && "ps-4",
                        // objectstack#45033 — a cell with nothing in it asks no
                        // width of its column: the row actions overlay is a
                        // column of no width, and the padding alone gave it 24px.
                        figure == null && lead == null && 'px-0',
                        isFrozen && 'sticky z-20',
                        isFrozen && colIndex === frozenColumns - 1 && scrolledX && FROZEN_EDGE_SHADOW,
                        isPinnedRight && 'sticky end-0 z-20',
                      )}
                      style={{
                        ...(isFrozen && { insetInlineStart: spansLeading ? 0 : measuredStickyLefts?.[leadingCellCount + colIndex] }),
                        ...(pinnedRightOffset ? { insetInlineEnd: pinnedRightOffset } : {}),
                      }}
                    >
                      {lead != null && figure != null ? (
                        <span className="flex items-center justify-between gap-3">
                          <span data-testid="data-table-summary-lead">{lead}</span>
                          <span>{figure}</span>
                        </span>
                      ) : lead != null ? (
                        <span data-testid="data-table-summary-lead">{lead}</span>
                      ) : figure}
                    </TableCell>
                  );
                })}
                {drawRowActionsColumn && <TableCell className="w-24 h-8 py-0 bg-background" />}
                {addColumnEnabled && <TableCell aria-hidden className="w-10 h-8 py-0" />}
              </TableRow>
            </tfoot>
            );
          })()}
        </Table>
      </div>
      {rightShadow && (
        <div
          aria-hidden="true"
          data-testid="data-table-scroll-shadow-right"
          className="pointer-events-none absolute top-0 z-30 w-6 bg-gradient-to-l from-foreground/10 to-transparent rtl:bg-gradient-to-r"
          // Measured offsets, like the frozen cells' offsets in this file: the
          // seam before the right-pinned columns and the box's scrollbars.
          style={{ insetInlineEnd: rightShadow.right, bottom: rightShadow.bottom }}
        />
      )}
      {/* objectstack#35678 — the host's floating bar (`floatingBar`), centred
          at the bottom of the scroll box, above the summary row. A zero-height
          box after the scroll box, held at the bottom of the viewport while a
          table taller than its page runs past it (`sticky`). */}
      {floatingBar != null && (
        <div className="pointer-events-none sticky bottom-0 z-30 h-0" data-testid="data-table-floating-bar">
          <div
            className={cn(
              "absolute inset-x-0 flex justify-center px-4",
              // 2.0625rem is the summary row's h-8 plus its 1px border-t:
              // the bar sits 1rem above the row instead of over it.
              summaryRow ? "bottom-[calc(2.0625rem+1rem)]" : "bottom-3",
            )}
          >
            {floatingBar}
          </div>
        </div>
      )}
      </div>

      {/* Pagination — hidden when only one page (no controls would be actionable) */}
      {pagination && !groupLayout && sortedData.length > 0 && totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-3 sm:px-4 py-2">
          <div className="flex items-center gap-2">
            <span className="text-xs sm:text-sm text-muted-foreground">{t('table.rowsPerPage')}:</span>
            <Select
              value={pageSize.toString()}
              onValueChange={(value) => changePageSize(Number(value))}
            >
              <SelectTrigger className="w-20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeChoices.map((n) => (
                  <SelectItem key={n} value={n.toString()}>{n}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs sm:text-sm text-muted-foreground">
              {t('table.pageInfo', { current: effectivePage, total: totalPages })}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                onClick={() => goToPage(1)}
                disabled={effectivePage === 1}
                aria-label={t('table.firstPage')}
              >
                <ChevronsLeft className="h-4 w-4 rtl:rotate-180" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => goToPage(effectivePage - 1)}
                disabled={effectivePage === 1}
                aria-label={t('table.previousPage')}
              >
                <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => goToPage(effectivePage + 1)}
                disabled={effectivePage === totalPages}
                aria-label={t('table.nextPage')}
              >
                <ChevronRight className="h-4 w-4 rtl:rotate-180" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => goToPage(totalPages)}
                disabled={effectivePage === totalPages}
                aria-label={t('table.lastPage')}
              >
                <ChevronsRight className="h-4 w-4 rtl:rotate-180" />
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* objectstack#28434 — the row context menu, opened at the pointer (or
          below the focused cell) by `openRowContextMenu`. Non-modal, so a
          right-click on another row reaches that row and reopens it there.
          Mounted only while open: a closed menu draws nothing, so a table
          nobody right-clicks renders exactly the markup it did before. */}
      {rowContextMenu && openRowContextMenuItems != null && (
        <DropdownMenu
          open
          onOpenChange={(open) => { if (!open) setRowContextMenu(null); }}
          modal={false}
        >
          <DropdownMenuTrigger asChild>
            <span
              aria-hidden
              tabIndex={-1}
              data-testid="row-context-menu-anchor"
              className="pointer-events-none fixed h-px w-px"
              style={{ left: rowContextMenu.x, top: rowContextMenu.y }}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="min-w-[180px]"
            data-testid="row-context-menu"
            onClick={(e) => e.stopPropagation()}
            onInteractOutside={() => { rowContextMenuClosedOutsideRef.current = true; }}
            onCloseAutoFocus={(e) => {
              // Esc or a chosen item: focus goes back to the row it opened on,
              // never to the invisible anchor.
              e.preventDefault();
              if (!rowContextMenuClosedOutsideRef.current) rowContextMenuReturnFocusRef.current?.focus();
              rowContextMenuClosedOutsideRef.current = false;
              rowContextMenuShownRef.current = false;
              const after = afterRowContextMenuRef.current;
              afterRowContextMenuRef.current = [];
              for (const run of after) run();
            }}
          >
            {openRowContextMenuItems}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Column header menu: a right-click, the design host's caret, or the
          header itself under `GridHeaderMenu` (objectstack#35876) opens it.
          Non-modal, like the row menu; mounted only while open. */}
      {contextMenu && (
        <DropdownMenu
          open
          onOpenChange={(open) => { if (!open) setContextMenu(null); }}
          modal={false}
        >
          <DropdownMenuTrigger asChild>
            <span
              aria-hidden
              tabIndex={-1}
              data-testid="column-context-menu-anchor"
              className="pointer-events-none fixed h-px w-px"
              style={{ left: contextMenu.x, top: contextMenu.y }}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            ref={columnMenuContentRef}
            align="start"
            className="min-w-[160px]"
            data-testid="column-context-menu"
            onClick={(e) => e.stopPropagation()}
            onInteractOutside={(e) => {
              // A press on the control the menu was opened from is that
              // control's own toggle: its click shuts the menu.
              const from = columnMenuReturnFocusRef.current;
              if (from && e.target instanceof Node && from.contains(e.target)) {
                e.preventDefault();
                return;
              }
              columnMenuClosedOutsideRef.current = true;
            }}
            onCloseAutoFocus={(e) => {
              // Esc or a chosen entry: focus goes back to the header (or the
              // caret) it was opened from, never to the invisible anchor.
              e.preventDefault();
              if (!columnMenuClosedOutsideRef.current) columnMenuReturnFocusRef.current?.focus();
              columnMenuClosedOutsideRef.current = false;
              const after = afterColumnMenuRef.current;
              afterColumnMenuRef.current = undefined;
              after?.();
            }}
          >
            {/* Sort entries exactly where the header sorts: the header's one
                predicate, `isColumnSortable`, over the same column. So a column
                declared `sortable: false` offers none (objectui#10727), and
                neither does a MASKED one (objectui#10657). */}
            {contextMenuColumn && isColumnSortable(contextMenuColumn) && (
              <>
                <DropdownMenuItem onSelect={() => applySort(contextMenu.columnKey, 'asc')}>
                  <ChevronUp className="h-3.5 w-3.5" />
                  {t('table.sortAsc')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => applySort(contextMenu.columnKey, 'desc')}>
                  <ChevronDown className="h-3.5 w-3.5" />
                  {t('table.sortDesc')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {/* A column that cannot be sorted for a reason worth saying keeps
                the entries, disabled, with the reason. */}
            {contextMenuColumn && !isColumnSortable(contextMenuColumn) && contextMenuColumn.sortDisabledReason && (
              <>
                <DropdownMenuItem disabled aria-describedby={sortReasonId}>
                  <ChevronUp className="h-3.5 w-3.5" />
                  {t('table.sortAsc')}
                </DropdownMenuItem>
                <DropdownMenuItem disabled aria-describedby={sortReasonId}>
                  <ChevronDown className="h-3.5 w-3.5" />
                  {t('table.sortDesc')}
                </DropdownMenuItem>
                <p id={sortReasonId} data-testid="column-sort-disabled-reason" className="max-w-[240px] px-2 pb-1.5 text-xs text-muted-foreground">
                  {contextMenuColumn.sortDisabledReason}
                </p>
                <DropdownMenuSeparator />
              </>
            )}
            {filterByColumn && (
              <DropdownMenuItem
                onSelect={() => { afterColumnMenuRef.current = filterByColumn; }}
                data-testid="column-menu-filter"
              >
                <ListFilter className="h-3.5 w-3.5" />
                {t('table.filterByColumn')}
              </DropdownMenuItem>
            )}
            {columnMovesBy(menuLeft) && (
              <DropdownMenuItem onSelect={() => moveColumn(contextMenu.columnKey, menuLeft)} data-testid="column-menu-move-left">
                <ArrowLeft className="h-3.5 w-3.5" />
                {t('table.moveColumnLeft')}
              </DropdownMenuItem>
            )}
            {columnMovesBy(menuRight) && (
              <DropdownMenuItem onSelect={() => moveColumn(contextMenu.columnKey, menuRight)} data-testid="column-menu-move-right">
                <ArrowRight className="h-3.5 w-3.5" />
                {t('table.moveColumnRight')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => hideColumn(contextMenu.columnKey)}>
              <X className="h-3.5 w-3.5" />
              {t('table.hideColumn')}
            </DropdownMenuItem>
            {fieldEntry && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => { afterColumnMenuRef.current = () => fieldEntry.onSelect(contextMenu.columnKey); }}
                  data-testid="column-menu-field"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  {fieldEntry.label}
                  {fieldEntry.note && <span className="ms-auto shrink-0 ps-4 text-xs text-muted-foreground">{fieldEntry.note}</span>}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
};

// Register the component
ComponentRegistry.register('data-table', DataTableRenderer, {
  namespace: 'ui',
  label: 'Data Table',
  icon: 'table',
  inputs: [
    { name: 'caption', type: 'string' },
    {
      name: 'columns',
      type: 'array',
      description: 'Array of { header, accessorKey, className, width, sortable, filterable, resizable }',
      required: true,
    },
    {
      name: 'data',
      type: 'array',
      description: 'Array of data objects',
      required: true,
    },
    { name: 'pagination', type: 'boolean' },
    { name: 'pageSize', type: 'number' },
    { name: 'searchable', type: 'boolean' },
    { name: 'selectable', type: 'boolean' },
    { name: 'sortable', type: 'boolean' },
    { name: 'exportable', type: 'boolean' },
    { name: 'rowActions', type: 'boolean' },
    { name: 'resizableColumns', type: 'boolean' },
    { name: 'reorderableColumns', type: 'boolean' },
    { name: 'className', type: 'string' },
  ],
  defaultProps: {
    caption: 'Enterprise Data Table',
    pagination: true,
    pageSize: 10,
    searchable: true,
    selectable: true,
    sortable: true,
    exportable: true,
    rowActions: true,
    resizableColumns: true,
    reorderableColumns: true,
    columns: [
      { header: 'ID', accessorKey: 'id', width: '80px' },
      { header: 'Name', accessorKey: 'name' },
      { header: 'Email', accessorKey: 'email' },
      { header: 'Status', accessorKey: 'status' },
      { header: 'Role', accessorKey: 'role' },
    ],
    data: [
      { id: 1, name: 'John Doe', email: 'john@example.com', status: 'Active', role: 'Admin' },
      { id: 2, name: 'Jane Smith', email: 'jane@example.com', status: 'Active', role: 'User' },
      { id: 3, name: 'Bob Johnson', email: 'bob@example.com', status: 'Inactive', role: 'User' },
      { id: 4, name: 'Alice Williams', email: 'alice@example.com', status: 'Active', role: 'Manager' },
      { id: 5, name: 'Charlie Brown', email: 'charlie@example.com', status: 'Active', role: 'User' },
      { id: 6, name: 'Diana Prince', email: 'diana@example.com', status: 'Active', role: 'Admin' },
      { id: 7, name: 'Ethan Hunt', email: 'ethan@example.com', status: 'Inactive', role: 'User' },
      { id: 8, name: 'Fiona Gallagher', email: 'fiona@example.com', status: 'Active', role: 'User' },
      { id: 9, name: 'George Wilson', email: 'george@example.com', status: 'Active', role: 'Manager' },
      { id: 10, name: 'Hannah Montana', email: 'hannah@example.com', status: 'Active', role: 'User' },
      { id: 11, name: 'Ivan Drago', email: 'ivan@example.com', status: 'Inactive', role: 'User' },
      { id: 12, name: 'Julia Roberts', email: 'julia@example.com', status: 'Active', role: 'Admin' },
    ],
  },
});
