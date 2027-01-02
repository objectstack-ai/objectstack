/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ObjectGrid Component
 * 
 * A specialized grid component built on top of data-table.
 * Auto-generates columns from ObjectQL schema with type-aware rendering.
 * Implements the grid view type from @objectstack/spec view.zod ListView schema.
 * 
 * Features:
 * - Traditional table/grid with CRUD operations
 * - Search, filters, pagination
 * - Column resizing, sorting
 * - Row selection
 * - Inline editing support
 */

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import type { ObjectGridSchema, DataSource, ViewData, TableSortItem, DataTableSchema, ListViewExportFormat, ListViewExportOptions, RecordNavigateAction } from '@object-ui/types';
import { isSystemManagedField, detectStatusField } from '@object-ui/types';
import { SchemaRenderer, isPermissionError, useDataScope, useNavigationOverlay, useAction, useSafeFieldLabel, usePredicateScope, useCapabilityGate, useRelatedRecordActions, notifyDataChanged, useMetadata, claimAnswerWarnings, toastRecordSave, useOwnWrites, createOwnWrites, useActionTextLocalizer, useDefinitionsRevision, keepSameDefinition, type RowRecordLinkOf } from '@object-ui/react';
// objectui#8920 — the grid reaches a cell renderer through THIS module and
// nowhere else. `getCellRenderer` / `resolveCellRendererType` are deliberately
// NOT imported here: six sites spelling the resolve three different ways is
// what dropped a `format`-hinted column's renderer, and one shared owner is
// what stops a seventh site picking a convention of its own.
import { resolveGridCellRendering } from './cellRendererResolution';
import { isMaskedGridColumn } from './maskedColumn';
import { ReferenceReads, formatCurrency, formatDate, getBadgeColorClasses, getBadgeHexAppearance, FieldEditWidget, hasFieldEditWidget, hasInCellPanelEditWidget, DISCRETE_EDIT_TYPES, coerceToSafeValue, MaskedCellRenderer, withKnownObjects, RICH_TEXT_FIELD_TYPES, resolveFormulaValueType } from '@object-ui/fields';
import { useLocalization, useDisplayLocale } from '@object-ui/i18n';
// Two resolvers, two vocabularies — the repo spells the distinction into the
// NAMES (objectui#4167). `resolveInlineI18nLabel` is the spec's own
// `resolveI18nLabel`: it resolves the INLINE per-locale map
// (`{ en: …, 'fr-FR': … }`) that `I18nLabel` carries. It does NOT accept
// objectui's keyed `{ key, defaultValue, params }` ref — that vocabulary lives
// on the FLAT `schema.ariaLabel` and is resolved by `SchemaRenderer` instead.
// Needed here since objectui#9092 restored `ObjectGridSchema.label` to the
// `string | I18nLabel` form `BaseSchema` has carried since objectui#4580: the
// two reads below put the label in STRING positions, so a map-valued label used
// to reach them as an object and the compiler could not say so.
import { resolveI18nLabel as resolveInlineI18nLabel } from '@objectstack/spec/browser-safe';
import { ObjectGridTitle } from './objectGridTitle';
import { resolveObjectGridTitle } from './objectGridTitleText';
import { groupingLevelLabel, groupingLevelOf } from './objectGridGroupingText';
import { stateMachineNextValues } from './inline-edit-options';
import { isStateMachineField, stateLabelOf, type StateChangeConfirm } from './objectGridStateConfirm';
import { useCellRequiredPrompt } from './objectGridRequiredPrompt';
import { cellReadOnlyKind, readOnlyOnEveryRecord, readOnlyReasonText, inlineTyping, inlineEditorPlacement, clearRefusalText, cellValueRefusal } from './objectGridCellFacts';
import { cellTextReader, cellTextTakes, cellTextWriter, pastesFromText } from './objectGridCellText';
import {
  Badge, Button, NavigationOverlay, EmptyValue,
  legacyRecordDrawerWidthKey, recordOverlayWidthStorageKey,
  Popover, PopoverContent, PopoverTrigger,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
  RefreshIndicator,
  DataEmptyState, EmptyStateLink, resolveIcon,
  HorizontalOverflowBox,
  toast,
  cn,
  GridCellSelectionProvider,
  GridHeaderMenuProvider,
  type GridCellSelection,
  type GridRangeWrite,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  WithheldFieldsNotice,
} from '@object-ui/components';
import { captureUpdateUndoData, resolveConditionalFormatting, declaredNameField, collectPredicateFieldRefs, buildExportFileName, resolveAffordance, resolveAffordanceGrant, resolveFieldAffordance, ownRowDeleteOf, isObjectExportOffered, type SchemaLike, isExpandableFieldType, isUnmaterializedFieldType, columnExportFields, columnsLeftOutText, relatedColumnRefused, refersToWithheldField, EXPORT_NOTICE_MS, exportedFewerText, exportRowLimit, exportTooLarge, parseRelatedColumn, readObjectSortability, isPlatformSortableField, filterPlatformSortableSort, filterRefusalSubject, fieldStaticallyReadOnlyByHand, FilterOperatorError, resolveRecordSourceConfig, resolveRecordSourceObjectName, partitionRowsByPredicate, csvBlob, readActionPayload, readWithheldFieldNames, withoutWithheldFilterFields, withoutWithheldSort, withheldNamesLeftOut, NO_WITHHELD_NAMES_LEFT_OUT, statedActionRecord } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import {
  RECORD_OVERLAY_DEFAULT_WIDTH,
  RecordDetailPanel,
  ConcurrentUpdateDialog,
  isConcurrentUpdateError,
  useDetailTranslation,
  StageChangeStarts,
  useRecordUpdateStarts,
  FieldHistoryPopover,
  fieldHistoryOffered,
  type ConcurrentUpdateConflict,
} from '@object-ui/plugin-detail';
import { nullLabelOf, withObjectUnitCode } from '@object-ui/core';
import { ChevronRight, ChevronLeft, ChevronsLeft, ChevronsRight, Download, Rows2, Rows3, Rows4, AlignJustify, Loader2, Check } from 'lucide-react';
import { useRowColor, rowTintClass } from './useRowColor';
import { phoneCardListColumns } from './objectGridPhoneCardColumns';
import { phoneCardTint } from './objectGridPhoneCardTint';
import { ruleRowLook } from './objectGridRuleRow';
import { GroupRow } from './GroupRow';
import { resolveRowCrudAffordances, resolveRowRecordCrudAffordance } from './rowCrudAffordances';
import { useRecordCrudVerdicts } from './hooks/useRecordCrudVerdicts';
import { useRowApprovalLocks } from './hooks/useRowApprovalLocks';
import { resolveLegacyRowActions } from './resolveLegacyRowActions';
import { rankRowActionDefs } from './rowActionArrangement';
import { useStagedActionLayout } from './stagedActionLayout';
import { resolveBulkActions, resolvePromotedBulkParams, selectionBarActions } from './resolveBulkActions';
import { useUndeclaredActionNamesWarning } from './undeclaredActionNames';
import { disabledReadsRecord, partitionBulkRows } from './bulkEligibility';
import { RowActionMenu } from './components/RowActionMenu';
import { BulkActionBar, FloatingSelectionBarAnchor } from './components/SelectionBar';
import { RowContextMenuItems, SelectionContextMenuItems } from './components/RowContextMenu';
import { BulkActionDialog } from './components/BulkActionDialog';
import type { AggregateSuccessReport, BulkRecordVerdict, BulkResult } from './hooks/useBulkExecutor';
import type { BulkActionDef } from '@object-ui/types';
import { type ObjectGridColumnDraft, normalizeColumns } from './objectGridColumns';
import { awaitRelatedRecords, relatedRecordRefused, useRelatedColumns, type RelatedColumnResolver } from './relatedColumns';
import { rowRecordId } from './objectGridLinkCell';
import { recordIsGone } from './objectGridRecordGone';
import { pruneSelectionToRows } from './objectGridSelection';
import { useGridRangeTranslation, useGridTranslation } from './objectGridTranslations';
import { inlineEditRuleRefusals, inlineRuleRefusalError } from './objectGridInlineRules';
import { DEFAULT_DISPLAY_PAGE_SIZE, DEFAULT_SELECTION_TYPE, type RowHeightMode, resolvePageSize, resolveRowHeightMode } from './objectGridDefaults';
import { type RowConflictChoice, type WrittenRowVersion, rowVersionOf, rowVersionToSend, writtenAfter } from './objectGridRowVersion';
import { type RowPatch, mergeSavedRow, rowsAsSaved } from './objectGridRowPatch';
import { usableGroupingFields } from './useGroupedData';
import { type CellSaveUndo, createCellUndoStack, isCellUndoKey, isRangeSaveUndo, undoKeyCellOf } from './objectGridCellUndo';
import { cellTokenReader, cellTokenWriter } from './objectGridCellToken';
import { useGridRangeSave } from './objectGridRangeSave';
import { type ObjectGridExternalPaginationProps, type ObjectGridFooterSummary, type ObjectGridRowGroup } from './objectGridProps';
import { FooterSummaryReport } from './objectGridFooterSummaryReport';
import { useObjectGridDiagnostics } from './objectGridDiagnostics';
import { useObjectGridQueryInputs } from './objectGridQueryInputs';
import { useObjectGridGroupingDecisions } from './objectGridGroupingDecisions';
import { useObjectGridRowLoad } from './objectGridRowLoad';
import { useObjectGridGrouping } from './objectGridGrouping';
import { hostedLoadOf, useHostedLoadReport, type ObjectGridHostedFetch } from './objectGridHostedFetch';
import { useBulkDialogOpenReport, type ObjectGridBulkDialogHost } from './objectGridBulkDialogHost';
import { temporalCellText } from './temporalCellFace';
import { useObjectGridSummaries, declaredColumnSummaryKey } from './objectGridSummaries';
import { SummaryCellPicker } from './objectGridSummaryPicker';
import {
  offeredColumnSummaries, isTemporalSummaryField, useSummaryTranslation, type ColumnSummaryType,
} from './useColumnSummary';
import { useObjectGridRowHeightSync } from './objectGridRowHeight';
import { OBJECT_GRID_COMPACT_CELL_CLASS } from './objectGridCompactRow';
import { useObjectGridColumnState } from './objectGridColumnState';
import { useObjectGridMobile } from './objectGridMobile';
import { phoneCardHostTitleKey, phoneCardIdColumnLast, phoneCardNameFieldKey, phoneCardPartIsBoolean, phoneCardPartIsDate, phoneCardPartIsNumeric, phoneCardPercentPart, phoneCardTitleDrawsFace, phoneCardUnlinkedTitle, PhoneCardFigures, PhoneCardSubtitle, PhoneCardTitleFace } from './objectGridPhoneCardFace';
import { useObjectGridGenerateColumns } from './objectGridGenerateColumns';
import { resolveObjectGridPersistedColumns } from './objectGridPersistedColumns';
import { resolveObjectGridActionsColumn, resolveObjectGridRowActionOffer } from './objectGridActionsColumn';
import { useInlineRowActionFold } from './objectGridInlineActionFold';
import { BULK_SELECT_ALL_MATCHING_CAP } from './bulkSelectAllMatchingCap';
import { CHANGE_OWNER_BULK_ACTION, MOVE_COMPANY_BULK_ACTION } from './components/BulkActionBar';
import { useIsListPageGrid, useListSelectionRequest, usePublishListSelectable, usePublishListSelecting } from './listPageScope';
import { useInfiniteRowLoad } from './objectGridInfiniteLoad';
export type { RetiredListColumnKey, ObjectGridColumnHolds, ObjectGridColumnDraft, ObjectGridColumn } from './objectGridColumns';
export type { ObjectGridColumnState, ObjectGridFooterSummary, ObjectGridExternalPaginationProps, ObjectGridRowGroup } from './objectGridProps';

/**
 * A view's declared `sort` → the shape the table's header indicators read.
 *
 * `[{ field, order }, …]` is the ONE spelling `@objectstack/spec` still
 * declares for `ObjectGridPropsSchema.sort` (objectui#8221 retired the string
 * clauses), and since objectui#8961 it is the only spelling this reader
 * admits. The headers agree with the fetch path on it: a view that arrives
 * sorted by `created_at desc` shows that arrow before anyone clicks anything —
 * otherwise the first click on that column produces `asc` while the list was
 * already `desc`, and the arrow tells the truth only from the second click on.
 *
 * ⭐ A retired string spelling (`"name desc"`, `["name desc", …]`) yields
 * NOTHING here, so it lights no arrow. That is the agreement, not an omission:
 * the fetch path REFUSES the same spelling and sends no `$orderby`
 * (objectui#8767). Between #8767 and objectui#8961 this reader was WIDER than
 * that path — it parsed the string and drew a confident arrow for an ordering
 * the query did not carry, a UI element stating something untrue about the rows
 * beside it, with nothing but a console line to say so.
 *
 * ⛔ Do not re-widen it for a stored `sys_metadata` row still carrying the old
 * spelling. The author is already told, once per spelling, by PR #8758's own
 * diagnostic at the fetch path — it quotes the offending value and prescribes
 * the array form. A second reading here would restore exactly the arrow the
 * wire cannot honour.
 *
 * The wire shape is NOT what moved: this block still sends its own
 * `"field order"` join string (see {@link toOrderByClause}), the shared sink's
 * `{field: direction}` map stays declined, and the server-side export path
 * reads `schema.sort` itself rather than through this function, so it was
 * already array-only and is untouched.
 *
 * Exported for the test that pins it against the fetch path's own reading.
 */
export function parseSchemaSort(sort: unknown): TableSortItem[] {
  const entries = Array.isArray(sort) ? sort : [];
  const items: TableSortItem[] = [];
  for (const entry of entries) {
    if (entry && typeof entry === 'object' && typeof (entry as any).field === 'string') {
      const { field, order } = entry as { field: string; order?: string };
      items.push({ field, order: String(order).toLowerCase() === 'desc' ? 'desc' : 'asc' });
    }
  }
  return items;
}

/**
 * Props of the `ObjectGrid` React component.
 *
 * Renamed off the bare `ObjectGridProps` (objectui#4650): from 17.0.0
 * `@objectstack/spec/ui` owns that name, where it is the AUTHORED props
 * document of the `object-grid` element — `z.input<typeof
 * ObjectGridPropsSchema>`, i.e. serialisable authoring keys only (`label`,
 * `fields`, `filter`, `pagination`, …). This is the RENDERER's props: a
 * live `dataSource`, the host pagination handles below, and eleven callbacks,
 * none of which can exist in authored metadata. Two layers under one word,
 * resolved the way this repo already resolved it for `PageHeaderProps` ->
 * `PageHeaderComponentProps` (app-shell) and the `Record*ComponentProps` family
 * in `@object-ui/types`.
 *
 * The barrel keeps `ObjectGridProps` as a deprecated alias of this type, so no
 * importer breaks. Tripwire: `__tests__/spec-symbol-4650.test.ts`.
 */
/**
 * The subset of the grid-level `operations` block that a row may answer for
 * ITSELF — the vocabulary {@link ObjectGridComponentProps.rowOperations} speaks.
 *
 * `update` / `delete` are the two the row kebab renders, and they are spelled
 * exactly as the authored `operations` block spells them, so one word means one
 * thing whether it is declared for the whole grid or resolved for one row. The
 * block's other members (`create`, `export`) are deliberately absent: neither
 * is a row affordance, so a per-row answer for them would have nowhere to land.
 */
export interface ObjectGridRowOperations {
  update?: boolean;
  delete?: boolean;
}

export interface ObjectGridComponentProps extends ObjectGridExternalPaginationProps {
  schema: ObjectGridSchema;
  dataSource?: DataSource;
  className?: string;
  /**
   * [objectui#10657] The object's field catalogue (`fields` of the definition
   * `getObjectSchema(objectName)` returns), handed down by a HOST that has
   * already read it. `ListView` passes the definition it fetched before its
   * rows; the grid answers every field-type question from it until its own
   * read of the definition lands, and from its own read after that.
   *
   * ## Why a host hands it down
   *
   * A host that fetches the rows hands them down as `data`, so they paint
   * before the grid's own schema read settles. Until then an untyped view
   * column over a `password` / `secret` field has no type, and the grid can
   * only withhold it (drawn as the mask, never as text). With the catalogue in
   * hand there is no such window: the column draws, and is flagged, from its
   * declared type at first paint.
   *
   * ## A RUNTIME prop, never authored metadata
   *
   * The name is the host channel decision batch #70 ruled for the object's
   * field catalogue (objectui#7742): `SchemaRenderer` strips an AUTHORED
   * `objectFields` on every spelling (objectui#8818), so only a host's React
   * prop can reach this slot, and no view author can supply a catalogue that
   * types a credential field as text.
   */
  objectFields?: Readonly<Record<string, unknown>>;
  /**
   * [objectui#12423] Row numbers on the leading cell, as a HOST says. Absent ⇒
   * off (objectstack#35663: the list's leading cell is the checkbox, always
   * shown; no list host passes it any more). A RUNTIME prop for a host that
   * opts in: the protocol declares no row-number key on a view, and none is
   * read off the node.
   */
  showRowNumbers?: boolean;
  /**
   * [objectui#12528] A HOST that draws its own footer row takes the column
   * summaries into it. When this is passed the grid draws no summary row of
   * its own and reports, in column order, what that row would have drawn —
   * `null` when it would draw none (no summary, a grouped grid, unmounted).
   * `ListView` passes it so the summaries sit at the right of its record-count
   * row: one footer row instead of two. Reported on a change of CONTENT, never
   * of identity. A RUNTIME prop, never authored metadata.
   */
  onColumnSummaryChange?: (summaries: readonly ObjectGridFooterSummary[] | null) => void;
  /**
   * [objectstack#35702] Draw the footer row on a flat table even when no
   * column declares a calculation: the record count in its first cell, each
   * column's calculation, if any, under it. A HOST prop (the list page), never
   * authored metadata.
   */
  residentSummaryRow?: boolean;
  /**
   * [objectstack#36149] Draw the phone's card rows (the record's title, one
   * summary line and its status chip) at any window width: a host whose box
   * is a phone's width on a desktop window, the side preview's child tab.
   * Absent: card rows below the 768 px app breakpoint only, as before. A HOST
   * prop, never authored metadata.
   */
  cardFace?: boolean;
  /**
   * [objectstack#40009] Where the row's actions are drawn. `'column'` (the
   * default): the right-pinned Actions column while the table fits its box,
   * the row-edge overlay while it overflows. `'overlay'`: always the overlay —
   * a column of no width whose cells show the row's actions at its right edge
   * on hover, on focus and while its menu is open (a related list's enlarged
   * face asks for it). A HOST prop, never authored metadata.
   */
  rowActionsPlacement?: 'column' | 'overlay';
  /**
   * [objectstack#38895] The fields the phone card's BODY reads, in priority
   * order, in place of the grid's own columns and the object's
   * `highlightFields`: its amount is the first that draws as money and its
   * subtitle the next three, as for both. A related list passes the list its
   * relationship declares (ADR-0035 §3/§4: the parent's `relatedLists` entry
   * `columns`, else the child's `highlightFields`), never the lookup back to
   * the page's own record, which is the same value on every card. Absent
   * ([objectstack#45792]): the columns this grid declares, as its table shows
   * them; the object's `highlightFields` where it declares none; else the
   * shown columns. Only the card reads it; the table keeps its columns. A HOST
   * prop, never authored metadata.
   */
  cardFields?: readonly string[];
  /**
   * [objectstack#40193] The field the phone card is titled by in place of the
   * object's declared name field (a related list whose child names itself
   * after the page's own record). A field the object does not have is
   * ignored. Only the card reads it. A HOST prop, never authored metadata.
   */
  cardTitleField?: string;
  /**
   * [objectstack#46178] The record each row leads to instead of its own: a
   * related list whose entry carries `recordLink`. A row it answers for opens
   * that record from its first column, from a press on the row and from its
   * phone card, which is titled by that record's name; `null` leaves the row
   * its own. Whenever the prop is given, every row's "⋮" offers Open, the
   * row's own record. A HOST prop, never authored metadata.
   */
  rowRecordLink?: RowRecordLinkOf;
  /**
   * [objectstack#41200] The card's subtitle draws EVERY field of its body
   * (`cardFields`, else the grid's own columns, else `highlightFields`) but the
   * title, the amount and the status chip, instead of the first three (two
   * for shown columns). For a host whose fields are exactly what the reader
   * asked to see, so none may go missing on a narrow box: a chat answer's
   * table, whose columns are the answer's. The parts wrap. A HOST prop, never
   * authored metadata.
   */
  cardShowsEveryField?: boolean;
  /**
   * [objectstack#35702] The host's own wording of the record count that leads
   * the footer row (the list's 「42 records」, plural forms included). Absent ⇒
   * the grid's 「Count 42」.
   */
  summaryRowLead?: (count: number) => React.ReactNode;
  /**
   * [objectstack#35702] Each footer cell becomes the menu that picks the
   * column's calculation (`null` = None). The grid draws the pick at once; the
   * host keeps it (on the view, or in a draft, objectstack#36194) and hands it
   * back as the column's `summary`. A host that answers `false`
   * (or a promise of it, or one that rejects) did not save it, and the grid
   * takes the pick back.
   */
  onColumnSummaryPick?: (field: string, summary: ColumnSummaryType | null) => void | boolean | Promise<void | boolean>;
  /**
   * [objectstack#35702] The fields whose calculation `onColumnSummaryPick` can
   * keep (the columns a saved view would carry); every other footer cell draws
   * its figure with no menu. Absent ⇒ every field column is offered.
   */
  summaryPickFields?: readonly string[];
  /** [objectstack#35702] Whether the resident footer row is drawn (it carries the record count). */
  onResidentSummaryRowChange?: (drawn: boolean) => void;
  /**
   * [objectstack#28461] The rows a GROUPED grid shows, group by group: every
   * open leaf group on the current page of groups, in display order, with its
   * heading and the rows drawn under it (a server-grouped group's current
   * page). A collapsed group draws no rows and is left out, and so is an open
   * group with none. Reported once every open group's page has answered, never
   * one group at a time (objectstack#42687). An ungrouped grid reports nothing;
   * a grouped one that stops drawing its groups reports none. Reported on a
   * change of CONTENT — the keys, headings and row ids — never of identity.
   * `ListView` passes it so a record pane opened from a row steps within that
   * row's group. A RUNTIME prop, never authored metadata.
   */
  onRowGroupsChange?: (groups: readonly ObjectGridRowGroup[]) => void;
  /**
   * [objectstack#42687] The host list handed this grid its own fetch and sends
   * none itself: its refresh signal, and where the grid tells how its load
   * stands. `ListView` passes it to a grid that groups on the server. A RUNTIME
   * prop, never authored metadata.
   */
  hostedFetch?: ObjectGridHostedFetch;
  /**
   * [objectstack#44673] The host list draws its own panels in this grid's
   * place: whether the bulk action dialog is open, so the host keeps the grid
   * (and the result the dialog shows) until it closes, and whether the grid
   * draws that dialog alone, over the host's panel. A RUNTIME prop, never
   * authored metadata.
   */
  bulkDialogHost?: ObjectGridBulkDialogHost;
  /**
   * [objectui#8674] Narrow ONE row's generic Edit / Delete entries — the layer
   * that lets a host withhold an operation the record itself cannot accept.
   *
   * ## Why this exists
   *
   * `operations` and the `onEdit` / `onDelete` wiring are GRID-level: they say
   * whether the affordance exists at all, identically for every row. A host
   * whose refusal is per RECORD had nowhere to put it, so it put the refusal in
   * the callback instead — `FieldDesigner`'s delete handler returned early on a
   * system field, after the grid had already drawn the button. The two states
   * it was distinguishing (`readOnly`, which withholds the callback, and
   * `isSystem`, which swallowed the click) differed in the code and did not
   * differ on screen: the author clicked a button drawn as available and got no
   * dialog, no toast, no console message. The operation an affordance cannot
   * perform is not offered.
   *
   * ## The contract
   *
   * Called with a row record; returns the overrides for THAT row. It is an
   * INTERSECTION, like every layer around it (the ADR-0103 bucket, the object's
   * `userActions`, the server's effective API operations, the principal's own
   * grant and the record-level explain verdict): `false` WITHHOLDS, and nothing
   * it returns can re-open what those closed. `true`, an omitted member, a
   * `null` / `undefined` return, and an absent prop all leave the verdict
   * exactly as the grid resolved it — so a caller that passes nothing renders
   * what it rendered before this prop existed.
   *
   * Scope is the row's kebab. Bulk delete rides `onBulkDelete` and the object
   * verdict behind the selection bar, which no per-row answer can speak for:
   * one selected row's `false` must not silently drop the other rows' action.
   */
  rowOperations?: (record: any) => ObjectGridRowOperations | null | undefined;
  /**
   * [objectui#13330] A host-drawn node beside ONE row's title: the cell of the
   * object's declared name field when a column shows it, else the first shown
   * column (the row actions are never it), and the title of the row's card in
   * the card view. Called with the row record; `null` / `undefined` draws
   * nothing, and so does an absent prop, so a caller that passes nothing
   * renders exactly what it rendered before this prop existed.
   *
   * The console's Users list on a managed environment passes a marker for a
   * user who holds nothing beyond the baseline. What the node says is the
   * host's; the grid only places it, after the cell's own content and never in
   * place of it, so the value, its link and its mask all stay as drawn.
   *
   * A RUNTIME prop, never authored metadata: it is a React node a host
   * composes, nothing an author writes, and no node key reaches it.
   */
  rowAdornment?: (record: any) => React.ReactNode;
  /**
   * [objectstack#26681] A host-drawn node beside ONE row's record LINK — the
   * link cell the row's record opens from (the primary field, or a column
   * authored `link: true`) — after the link and never inside it, in the grid
   * and in the card view's title alike. Called with the row record; `null` /
   * `undefined` draws nothing, and so does an absent prop, so a caller that
   * passes nothing renders exactly what it rendered before this prop existed.
   *
   * Not {@link rowAdornment}: that one sits beside the row's TITLE, the
   * declared name field's column when shown, which need not be the column
   * that opens the record. The console's object list passes an "open as full
   * page" arrow for a row that opens the drawer, so it belongs at the link.
   *
   * A RUNTIME prop, never authored metadata: it is a React node a host
   * composes, nothing an author writes, and no node key reaches it.
   */
  recordLinkAdornment?: (record: any) => React.ReactNode;
  /**
   * [objectstack#36897] Host-drawn cells, by column field: a shown column
   * whose field is a key here draws what the host returns for the row, in
   * place of the grid's own cell renderer. Called with the row's value at
   * that field and the row record. A column whose field is not a key keeps
   * the grid's own cell, and an absent prop changes nothing.
   *
   * For a host whose rows are not records of an object (the console's
   * metadata list: a switch with a confirm, a lock, a clone button): the grid
   * still owns the table, its header, sort arrows, paging and row clicks; the
   * host owns what a cell says. Table view only: the phone's card rows keep
   * the grid's own title and summary.
   *
   * The table keeps its columns as state, re-seeded after a change of their
   * identity: a host whose cells draw from state of its own passes the same
   * functions on every render and reads that state when called (a ref), so
   * a change redraws at once.
   *
   * A RUNTIME prop, never authored metadata: it is a React node a host
   * composes, nothing an author writes, and no node key reaches it.
   */
  hostCells?: Readonly<Record<string, (value: any, record: any) => React.ReactNode>>;
  /**
   * [objectstack#36897] A host-chosen tint for ONE row, as a colour name of
   * the palette `rowColor` resolves (`red`, `amber`, …). `null`, `undefined`
   * or a name outside the palette tints nothing; where it names one it wins
   * over the row's authored `rowColor`. The tint reaches the row's sticky
   * cells as `rowColor`'s does.
   *
   * A RUNTIME prop, never authored metadata: the host decides it, and no node
   * key reaches it.
   */
  rowTint?: (record: any) => string | null | undefined;
  /**
   * [objectstack#33317] Whether a click on a row opens anything, as the HOST
   * that owns the row click knows it. `false` ⇒ the row's record-link cells
   * (the primary field, and columns authored `link: true`) draw their value as
   * plain text, with no anchor and no `role="link"`, and the row's right-click
   * menu offers no Open / Open in new tab; its actions stay. On a phone the
   * row's card draws no pointer and no hover wash (objectstack#33548), and its
   * "⋮" stays. The row click itself still reaches `onRowClick`, so whatever
   * else the host routes through it is untouched. Absent (or `true`) ⇒ every
   * row is drawn as before.
   *
   * The grid cannot read this off `onRowClick`: a host passes that handler for
   * every row and decides inside it, as the console's object list does for a
   * view authored `navigation.mode: 'none'` or a list-only object.
   *
   * A RUNTIME prop, never authored metadata: the host resolves it, and no node
   * key reaches it.
   */
  rowOpensRecord?: boolean;
  /**
   * The host draws this list as a preview and turned editing off itself, on a
   * view that allows it. A cell then says it is a preview; without this it
   * would say the view turned editing off, which its author never did.
   * `'designMode'` when it is the running app in Design mode, no preview
   * (objectstack#46419): the cell names that mode instead.
   *
   * A HOST prop, never a schema key.
   */
  editingHeld?: boolean | 'designMode';
  /**
   * [objectstack#35684] The select-first cell model, as the HOST that owns
   * the page asks for it (the list page does). `true` ⇒ a click selects a
   * cell and never edits it or opens the record; double-click, Enter, F2 or
   * typing edits (Space included); each committed cell saves at once and
   * updates its own row (objectstack#35685); a cell that opens no editor says
   * why (`describeCell`, `./objectGridCellFacts`). Absent ⇒ the model follows
   * whether the grid renders editable (objectstack#36270): an editable grid is
   * select-first, a read-only one keeps click-to-open.
   *
   * Only `true`: the staged opt-out `cellSelection={false}` (click-to-edit, a
   * pending-changes bar and "Save All") is retired (objectstack#35827). An
   * editable grid has one editing model; a read-only grid keeps click-to-open
   * without the prop.
   *
   * A RUNTIME prop, never authored metadata: the host decides it, and no node
   * key reaches it.
   */
  cellSelection?: true;
  /**
   * [objectstack#35876] The column header opens the column menu (sort
   * ascending, sort descending, hide) instead of sorting on a click, as the
   * HOST that owns the page asks for it (the list page does). Absent ⇒ a
   * header click sorts, as before this prop existed.
   *
   * A RUNTIME prop, never authored metadata: the host decides it, and no node
   * key reaches it.
   */
  headerMenu?: boolean;
  /**
   * [objectstack#35955] Hears the column menu's "Hide column" with the
   * column's field, as the HOST that keeps the columns shown asks for it (the
   * list page holds the hidden fields in its draft, as its hide-fields eye
   * does). The table hides the column either way. Absent ⇒ the hide lives in
   * the table's own state alone, as before this prop existed.
   *
   * A RUNTIME prop, never authored metadata: the host decides it, and no node
   * key reaches it.
   */
  onColumnHide?: (field: string) => void;
  /**
   * [objectstack#43834] The action of the column menu's "Filter by this
   * column", by the column's field (a related column's path included), or
   * `undefined` for a column the host offers no filter on.
   *
   * A RUNTIME prop, never authored metadata, as `onColumnHide` is.
   */
  onColumnFilter?: (field: string) => (() => void) | undefined;
  /**
   * [objectstack#36015] Opens a record that a lookup cell's chip names, in
   * place, as the HOST that owns the page does it (the list page opens it in
   * its side drawer). With {@link cellSelection}, a single click on such a
   * chip opens its record here and selects the cell, and the cell draws an
   * edit button on hover and while selected. A chip naming a person
   * (`sys_user`) is not one: it only selects. Absent ⇒ a chip only selects
   * its cell, as before this prop existed.
   *
   * A RUNTIME prop, never authored metadata: the host decides it, and no node
   * key reaches it.
   */
  openReferencedRecord?: (objectName: string, recordId: string) => void;
  /**
   * TWO parameters since objectui#9357, and the second is not decoration: this
   * prop reaches `useNavigationOverlay` as its `onRowClick`, and `handleClick`
   * invokes it as `onRowClick(record, event)` — the modifier payload a host
   * needs to implement Cmd/Ctrl/middle-click for itself. Declaring one
   * parameter hid the second on the ONE line a host reads. Spelled `any` and
   * not `HandleClickModifiers` for the reason objectui#9341 measured on
   * `ObjectKanbanSchema.onCardClick`: that interface lives in
   * `@object-ui/react`, the published twins in `@object-ui/types` may not name
   * it, and a host that discovered the payload from the implementation
   * annotated it `React.MouseEvent` — which a narrower declaration refuses
   * contravariantly. `BaseSchema`'s own `onClick` / `onChange` / `onSubmit`
   * already use this spelling for exactly this situation.
   */
  onRowClick?: (record: any, event?: any) => void;
  /**
   * Called for page-level navigation with the record id and a
   * {@link RecordNavigateAction} — a navigation-MODE token from a closed
   * vocabulary: `'view'` opens the record page, `'new_window'` opens it in a
   * new browser tab.
   *
   * [objectui#9547] The tenth callback on this interface, and the channel a
   * programmatic caller should use: its nine siblings below are props here
   * too, and `ObjectGridSchema.onNavigate`'s own docblock sends callers to
   * this interface for it. That schema key still works — it is the
   * same slot reached off the node — and when BOTH are supplied, THIS PROP
   * WINS (maintainer ruling C on objectui#9547: the programmatic caller is the
   * nearer party). `onRowClick` above still takes full priority over either:
   * a host that owns the row click owns navigation too.
   */
  onNavigate?: (recordId: string | number, action: RecordNavigateAction) => void;
  onEdit?: (record: any) => void;
  onDelete?: (record: any) => void;
  onBulkDelete?: (records: any[]) => void;
  /**
   * objectstack#35403 — the built-in bulk Change Owner. A host wires it where
   * the object offers the action; the rows then take a selection (as a bulk
   * action does), and the selection bar offers 「Change Owner」 among its bulk
   * actions unless {@link bulkChangeOwnerOffered} is `false` — at any count,
   * except on a list page, where one selected record shows that record's own
   * actions instead and the bulk entries start at two. It is handed the
   * selected rows (the expanded set when 「select all matching」 is on). The host owns the dialog and its per-row report, as
   * `onBulkDelete`'s host owns the delete confirmation.
   */
  onBulkChangeOwner?: (records: any[]) => void;
  /**
   * objectstack#35403 — whether the selection bar draws 「Change Owner」 now.
   * `false` keeps the entry off while {@link onBulkChangeOwner} still makes the
   * rows selectable: a host that asks the caller's transfer verdict only once
   * a selection is open needs the selection before it has the answer. Omitted,
   * the entry is drawn wherever `onBulkChangeOwner` is wired.
   */
  bulkChangeOwnerOffered?: boolean;
  /**
   * objectstack#44086 — the built-in bulk Move to Another Company, wired by the
   * host, handed the selected rows and held back by {@link bulkMoveCompanyOffered}
   * exactly as {@link onBulkChangeOwner} is by its own.
   */
  onBulkMoveCompany?: (records: any[]) => void;
  bulkMoveCompanyOffered?: boolean;
  onCellChange?: (rowIndex: number, columnKey: string, newValue: any, row: any) => void;
  onRowSave?: (rowIndex: number, changes: Record<string, any>, row: any, startedOn?: any) => void | Promise<void>;
  onRowSelect?: (selectedRows: any[]) => void;
  onAddRecord?: () => void;
}

/**
 * Helper to get data configuration from schema.
 *
 * The ruled three-rung ladder itself (`data`, then `staticData`, then
 * `objectName`) is `resolveRecordSourceConfig` in `@object-ui/core` — ONE
 * implementation of a contract published on both faces (`77cb489b4`), which
 * this file used to hand-copy (`ce2aaefe1`).
 *
 * What used to stay here was the head above it: the bare-array `data`
 * shorthand, which lifted `data: [...]` to `{ provider: 'value', items }`.
 * ⛔ IT IS GONE (objectui#8348, decision batch #83, maintainer verbatim
 * 「8348 以协议为准」 — the contract decides).
 *
 * MEASURED on `@objectstack/spec` 17.4.0:
 * `ComponentPropsMap['object-grid'].data` is the `ViewData` union, and its own
 * description names the refusal — *"Static inline rows live at
 * `{ provider: 'value', items: [...] }`; the bare-array shortcut is refused —
 * see migration `object-grid-data-view-data-converged`"*. This block's own
 * registration publishes the same arm (`{ name: 'data', type: 'object' }` in
 * `index.tsx`), and `gridDataInputContract.test.ts` has pinned that declaration
 * since objectui#5090. The head was the last carrier of a spelling every one of
 * those faces refuses, so `data` is honoured here on the OBJECT arm only and
 * the shared rung is passed `'view-data'`.
 *
 * ⛔ WHAT THIS REACHES, measured per CARRIER — do NOT read it as "the array is
 * gone". An authored `data` array reaches this component TWICE: as
 * `schema.data`, which this function used to lift, and as the `data` PROP,
 * because `SchemaRenderer` spreads every non-metadata node key and
 * `index.tsx` forwards `{...rest}`. That prop is `passedData` below, and it
 * lifts an array to `{ provider: 'value', items }` at HIGHER priority than this
 * ladder — it is the channel a host such as `ListView` uses to hand down rows it
 * already fetched, and it is indistinguishable here from an authored key.
 *
 * ⇒ at the ladder the array is no longer a record source; through
 * `SchemaRenderer` an authored `data: [ …rows… ]` still draws, from the props
 * channel. Both halves are pinned in
 * `__tests__/gridBareArrayDataRefused-8348.test.tsx`, which had to correct its
 * own first draft on exactly this point. Collapsing the two carriers would take
 * the host path with it and is outside objectui#8348's scope — reported on the
 * card, not changed in passing.
 *
 * The declared spelling for inline rows is
 * `data: { provider: 'value', items: [...] }`, and the deprecated `staticData`
 * array still works as before.
 */
function getDataConfig(schema: ObjectGridSchema): ViewData | null {
  return resolveRecordSourceConfig(schema, 'view-data');
}

/**
 * The relational copy set and `applyRelationalMeta` moved to
 * `./relationalMetaKeys` for objectui#6875. The list there is DERIVED from a
 * table classifying every key swept off the three `@object-ui/fields` consumers,
 * and a gate re-derives that read set from their sources — so the copy set can
 * no longer drift into being a strict subset of what those consumers read,
 * which is what it had silently become. Read that file's docblock before
 * adding, removing or re-spelling a key.
 *
 * ⚠️ What this bag actually feeds is ONE of those three: the read-only cell.
 * `fieldMeta` is handed to `<CellRenderer field={…}>` and nowhere else in this
 * file. The inline picker is the OTHER seam — `renderCellEditor` below looks
 * the field up in `objectSchema` and spreads the whole def into the widget, so
 * a picker key reaches `LookupField` whether or not it is on the copy set.
 * Measured in `__tests__/lookupPickerKeys-7154.test.tsx` (objectui#7154).
 */

/**
 * ⭐ THE SCHEMA SLOT THIS GRID FILLS (objectui#6459) — the receiver half of the
 * seam whose producer half #6004 typed. `dataTableSchema` below was
 * `const dataTableSchema: any`, so the ~46 keys assembled there were checked
 * against nothing, while the `DataTableSchema` this file imports went unused as
 * that object's annotation.
 *
 * ## Why the fix is not `: DataTableSchema` — measured before choosing this shape
 *
 * objectui#6459's sizing note predicted a bare annotation would be inert
 * because `buildGroupedTableSchema` re-emits the value through a spread and
 * excess-property checking is a freshness check. Measured here (on
 * `38a123cac`), the truth is stronger and the spread is not even needed:
 *
 *   1. `const dataTableSchema: DataTableSchema = {`, everything else unchanged,
 *      PLUS an undeclared `bogusKeyForProbe6459: true` WRITTEN OUT LONGHAND in
 *      the (fresh) literal  →  `tsc --noEmit` exit 0, ZERO diagnostics.
 *
 * The reason was `BaseSchema`'s `[key: string]: any` index signature, which
 * `DataTableSchema` inherited until objectui#8347: under an index signature
 * EVERY key is a member,
 * so excess-property checking never has a non-member to refuse — at a fresh
 * literal, through a spread, anywhere. It is the terminal case of the rule the
 * `options` tombstone above records ("a pin enforced by a key's non-membership
 * silently stops enforcing the moment the key becomes a member"): with an
 * index signature there is no non-membership to enforce with, ever.
 *
 * `RemoveIndexSignature` stripped it (since objectui#8347 it strips nothing on
 * `DataTableSchema`) — DERIVED from `DataTableSchema`, never a
 * hand-copied member list, so a member added there tomorrow flows in on its
 * own and two enumerations of one vocabulary never exist. With the signature
 * gone, the same probe goes red (TS2353 naming the key), measured at both
 * annotated literals — the flat one and `buildGroupedTableSchema`'s return.
 *
 * ## What the instrument is, and is not (pinned in dataTableSchemaSlot-6459.test.ts)
 *
 * Both writers of this type are object literals sitting DIRECTLY in annotated
 * positions (a `const` initializer; an annotated arrow's parenthesized return),
 * so unlike `generateColumns()` — where `.map()` laundered freshness away and
 * only `?: never` tombstones could bite — excess-property checking is live
 * here for longhand keys, and the group literal's spread source is itself the
 * checked `const`, so every key entering that spread was already refused or
 * admitted at ITS literal. What this shape does NOT do is refuse an undeclared
 * key riding a NON-FRESH value assigned into the slot (assignability admits
 * extra keys; that is structural typing, not a bug here) — per-key `?: never`
 * tombstones remain the instrument for a key RETIRED by ruling, but an open
 * census cannot be tombstoned, because a tombstone needs the key's name.
 *
 * ## The census this annotation surfaced — CLOSED, re-derived by objectui#7196
 *
 * Diffing the 46 keys the flat literal writes (plus the 8 the group literal
 * re-writes) against `DataTableSchema` + `BaseSchema` declared members left
 * exactly TWO undeclared keys when this was written. Re-derived on 2026-09-01
 * against the same two literals (still 46 and 8), it now leaves **ZERO**. Both
 * halves closed:
 *
 *   - the card's speculative list (`pagination`, `manualPagination`, `rowCount`,
 *     `frozenColumns`, `singleClickEdit`, `selectionResetKey`,
 *     `disableInnerScroll`, `borderless`) was already declared then, and is
 *     still declared now — except `singleClickEdit`, the TABLE's own key, which
 *     left with the staged editing model (objectstack#35827; the `object-grid`
 *     key of that name was retired by objectstack#36270);
 *   - the two keys that survived that diff, `renderCellEditor` and
 *     `cellClassName`, were DECLARED by `bf97b98c8` (maintainer ruling
 *     2026-08-30) on three surfaces:
 *       · `packages/types/src/data-display.ts` — the members themselves
 *       · `packages/types/src/zod/data-display.zod.ts` — the Zod mirror
 *       · `packages/types/src/__tests__/data-table-declared-keys-6882.test.ts`
 *         — an `Equal` (not `extends`) exact-shape pin
 *
 * ⇒ The ruling this census was filed for HAPPENED, and it went the declare way.
 * `ObjectGridDataTableSchemaHolds` below is therefore redundant rather than
 * load-bearing — the position `headerIcon` reached at objectui#6615 — and
 * removing it is the same separate, MEASURED step objectui#6424 took there. Its
 * docblock carries what #7196 measured toward that.
 *
 * ### What the two entries used to say, and what is true instead
 *
 *   - `renderCellEditor` — said HELD, read "via its own `(schema as any)`
 *     cast", and called the `packages/types` ruling still open. All three are
 *     over: the key is declared, the cast went with the declaration
 *     (`data-table.tsx` reads `schema.renderCellEditor` directly; the line where
 *     the cast stood still spells it, as a quotation inside its own
 *     correction), and the ruling landed. BEHAVIOUR is unchanged and always
 *     was — a returned widget takes the cell, `null` falls through to the
 *     built-in text / number / date inputs.
 *   - `cellClassName` — said HELD, and described the key as folded "into every
 *     body cell's `className`". The hold is over (declared by the same `bf97b98c8`);
 *     the DESCRIPTION was wrong from the day it was written, which is the more
 *     useful half of this correction. Measured: `data-table.tsx` folds the
 *     SCHEMA-level key at exactly three sites and every one is a UTILITY cell —
 *     the selection checkbox, the row-number cell, the row-actions cell. It
 *     never reaches a data cell; a data cell folds `col.cellClassName`, the
 *     per-column twin declared on `TableColumn`. The two class slots style
 *     DISJOINT cells and never combine on one. So what breaks when the schema
 *     key is absent is NOT "density stops reaching cells": data cells keep
 *     their density, because `applyDensity` below puts the same class on every
 *     column. What breaks is the checkbox / row-number / row-actions cells
 *     falling out of height alignment with the data beside them, which is why
 *     this grid sets BOTH slots. `bf97b98c8`'s declaration is where the authoritative
 *     version of this now lives; this is the local copy agreeing with it.
 *     ⭐ GUARDED SINCE `4eb665bcf`: the cell set is MEASURED in the rendered
 *     DOM by `packages/components/src/renderers/complex/__tests__/`
 *     `data-table-cellClassName-population-6921.test.tsx` — the fence (a data
 *     cell does NOT fold this key) and the non-regression (the three utility
 *     cells DO) — and this entry's wording is pinned against that measurement
 *     by `cellClassNameCensusProse-6921.test.ts` beside the slot suite. The
 *     false sentence was copied forward for three days before anyone measured
 *     it; a re-wording here that drops a cell name or revives the hold goes red.
 *
 * ⛔ The old closing note ("do not fix either hold by declaring the key on
 * `DataTableSchema` as a rider — that package is published surface with its own
 * review floor") governs nothing now. It was asking for the ruling to be taken
 * deliberately at that package's floor, and that is exactly how `bf97b98c8` took it.
 */
/**
 * The grid table's frame (objectstack#35548): every header cell at 13px, and
 * the row lines a shade off the background rather than a rule.
 * objectstack#36048 — the header is 36px tall, as the default row is, and a
 * line of the same shade and weight as the row lines runs between columns in
 * the header, the rows and the footer row (none after the last cell). The
 * line is an inset shadow on the cell's right edge, not a border: the table
 * collapses its borders, and a collapsed border belongs to the table, so a
 * frozen (sticky) cell's border stays behind when the rows scroll sideways
 * and the frozen columns lose their lines. The inset shadow is the cell's
 * own and composes with the last frozen column's scroll shadow.
 */
export const OBJECT_GRID_TABLE_DENSITY = [
  '[&_thead_th]:h-9 [&_thead_th]:py-0 [&_thead_th]:text-xs [&_tbody_tr]:border-border/50',
  '[&_th:not(:last-child)]:inset-shadow-[-1px_0_0_0] [&_th:not(:last-child)]:inset-shadow-border/50 [&_td:not(:last-child)]:inset-shadow-[-1px_0_0_0] [&_td:not(:last-child)]:inset-shadow-border/50',
  // A referenced record (a lookup's link) is a small chip led by its name's
  // first letter; an option label keeps its colour, less saturated.
  '[&_td_a[data-record-link]]:inline-flex [&_td_a[data-record-link]]:h-5 [&_td_a[data-record-link]]:max-w-full [&_td_a[data-record-link]]:items-center [&_td_a[data-record-link]]:gap-1 [&_td_a[data-record-link]]:rounded-md [&_td_a[data-record-link]]:bg-muted [&_td_a[data-record-link]]:px-1.5 [&_td_a[data-record-link]]:text-foreground [&_td_a[data-record-link]]:hover:no-underline [&_td_a[data-record-link]]:hover:bg-accent',
  '[&_td_a[data-record-link]]:before:flex [&_td_a[data-record-link]]:before:h-3.5 [&_td_a[data-record-link]]:before:w-3.5 [&_td_a[data-record-link]]:before:shrink-0 [&_td_a[data-record-link]]:before:items-center [&_td_a[data-record-link]]:before:justify-center [&_td_a[data-record-link]]:before:rounded-sm [&_td_a[data-record-link]]:before:bg-muted-foreground/20 [&_td_a[data-record-link]]:before:text-[10px] [&_td_a[data-record-link]]:before:font-medium [&_td_a[data-record-link]]:before:content-[attr(data-initial)]',
  '[&_td_[data-select-badge]]:saturate-[.6]',
].join(' ');

type RemoveIndexSignature<T> = {
  [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K];
};

/** `DataTableSchema`'s DECLARED members only — any index signature stripped (it has none since objectui#8347). */
export type DeclaredDataTableSchema = RemoveIndexSignature<DataTableSchema>;

/**
 * The SCHEMA-level keys this grid holds at the seam — the schema-slot sibling
 * of `ObjectGridColumnHolds`. Shapes mirror the CONSUMER's reads in
 * `data-table.tsx`, not what this file happens to pass.
 *
 * ⚠️ "Undeclared by `DataTableSchema`" was this type's ENTRY CONDITION, and —
 * exactly as `ObjectGridColumnHolds` warns about its own — it is a claim about
 * ANOTHER package that can stop being true with nothing going red here. It
 * stopped being true on 2026-08-30: `bf97b98c8` declared BOTH members. As of
 * objectui#7196 this type holds nothing; every member is redundant with
 * `DeclaredDataTableSchema`.
 *
 * ⛔ Kept rather than deleted, because deleting a member of an EXPORTED type is
 * a change of a different kind and gets its own card — the order objectui#6615
 * → #6424 took for `headerIcon`. What #7196 measured, so that card can start
 * from a reading instead of a guess:
 *
 *   - each member's shape is `Equal` (not merely assignable) to the upstream
 *     declared member, so removing it cannot narrow or widen the seam;
 *   - the seam's `cellClassName` is already reduced (`string & string` is
 *     `string`), while its `renderCellEditor` resolves to the SAME signature
 *     intersected with itself. That is inert — mutually assignable with the
 *     declared member, measured in both directions — but it is the one visible
 *     trace the redundant hold leaves, and it is what the exact-shape pin in
 *     `packages/types` would report if pointed at the seam type;
 *   - unlike `ObjectGridColumnHolds.pinned`, neither member is its own ONLY
 *     declaration on the emitted type, so deleting them deletes nothing from
 *     it. That is precisely the ⛔ contrast `ObjectGridColumnHolds` spells out,
 *     and this type is now on the other side of it.
 *
 * ⭐ GUARDED SINCE objectui#7201 — this is the one paragraph that changed.
 * Until then nothing above was mechanically checked, which is how it went stale
 * unseen: `dataTableSchemaSlot-6459.test.ts` pinned only that the seam ACCEPTS
 * both keys, an assertion that stays green whether they are held HERE or
 * declared THERE. That suite now also carries the column-level twin's shape
 * (`columnHoldsExpiry-6424.test.ts`, which asserts `TableColumn` does NOT
 * declare `pinned`), transplanted: a compile-time verdict per member of this
 * type, recording whether `DataTableSchema` declares that key. Both members are
 * pinned DECLARED today, so a revert upstream reddens; and the key set itself is
 * pinned, so a member added or removed here reddens too. ⚠️ The transplant is
 * NOT literal in one respect, deliberately: the probe reads
 * `DeclaredDataTableSchema`, not `DataTableSchema`, because the index signature
 * stripped above made the raw type answer "declared" to EVERY key — measured,
 * and pinned in that suite as its own control, which is flipped since
 * objectui#8347 removed the signature.
 *
 * ⇒ Anything in this census that a reader would otherwise have to re-measure by
 * hand is still prose; what is mechanical is the ENTRY CONDITION of the two
 * holds below. ⛔ Do not read the gate as covering the rest of the census — the
 * 46-key derivation is still hand-maintained, and whether this repo wants a
 * derivation gate over it is the question objectui#7201 left for a ruling.
 */
export type ObjectGridDataTableSchemaHolds = {
  /**
   * REDUNDANT since `bf97b98c8` (2026-08-30) — `DataTableSchema` declares this
   * key itself now, with a shape measured `Equal` to this one. `data-table`
   * calls it to render a host cell editor; returning `null` falls through to the
   * built-in text / number / date inputs. objectui#7188 added `pendingRow` (the
   * persisted `row` merged with the row's staged, unsaved edits) upstream, and
   * this copy carries it too so the seam's intersection stays INERT — `Equal`
   * in both directions, as #7196 measured — rather than becoming a second,
   * narrower signature that a `pendingRow`-reading host would trip on.
   */
  renderCellEditor?: (ctx: {
    column: any;
    row: any;
    pendingRow: any;
    value: any;
    stage: (v: any) => void;
    commit: (v?: any) => void;
    cancel: () => void;
  }) => React.ReactNode;
  /**
   * REDUNDANT since `bf97b98c8` (2026-08-30) — `DataTableSchema` declares this
   * key itself now, with a shape measured `Equal` to this one. `data-table`
   * folds it into the three UTILITY body cells (selection, row-number,
   * row-actions) and never into a data cell, which folds
   * `TableColumn.cellClassName` instead.
   */
  cellClassName?: string;
};

/** What this grid is allowed to write into the `data-table` schema slot. */
export type ObjectGridDataTableSchema =
  DeclaredDataTableSchema & ObjectGridDataTableSchemaHolds;

/**
 * [objectstack#28461] Reports the open groups a grouped grid draws, with their
 * rows, to a host (`onRowGroupsChange`). Renders nothing. Keyed on the groups'
 * keys, headings and row ids, never on an array's identity (AGENTS.md #10):
 * every render builds new arrays, and an equal set sends nothing. Unmounting —
 * the grid stops drawing groups — reports none.
 *
 * While the open groups' pages are still answering (`settling`) nothing is
 * sent and the last report stands (objectstack#42687): the host reads once
 * over the rows reported (`ListView`'s comment dots), and a report per group
 * made it read once per group.
 */
function RowGroupsReport({
  groups,
  settling,
  onChange,
}: {
  groups: readonly ObjectGridRowGroup[];
  settling: boolean;
  onChange: (groups: readonly ObjectGridRowGroup[]) => void;
}) {
  const key = JSON.stringify(
    groups.map((group) => [group.key, group.label, group.rows.map((row) => row?.id ?? row?._id ?? null)]),
  );
  const latest = React.useRef({ groups, onChange });
  latest.current = { groups, onChange };
  const sentKey = React.useRef<string | null>(null);
  useEffect(() => {
    if (settling || sentKey.current === key) return;
    sentKey.current = key;
    latest.current.onChange(latest.current.groups);
  }, [key, settling]);
  useEffect(() => () => latest.current.onChange([]), []);
  return null;
}

/** A rating field's star count: its declared `max`, else `Field.rating`'s default of 5. */
function ratingScaleOf(fieldDef: unknown): number {
  const max = (fieldDef as { max?: unknown } | null | undefined)?.max;
  return typeof max === 'number' && max > 0 ? Math.floor(max) : 5;
}

/**
 * objectstack#36015 — whether a column's cells are reference cells whose chips
 * open their record in place: a lookup, master-detail or tree field naming a
 * record of any object but the person object. A chip naming a person only
 * selects its cell.
 */
function opensReferenceInPlace(fieldDef: { type?: unknown; reference?: unknown } | undefined): boolean {
  const type = fieldDef?.type;
  if (type !== 'lookup' && type !== 'master_detail' && type !== 'tree') return false;
  return fieldDef?.reference !== 'sys_user';
}

/**
 * objectstack#35688 — how wide a field type's editor layer starts. The layer
 * is never narrower than its cell and grows to fit this; the editor fills it.
 */
function cellEditorWidthClass(type: string): string {
  // objectstack#36023 — a rich-content field's text box, as wide as a textarea's.
  if ((RICH_TEXT_FIELD_TYPES as readonly string[]).includes(type)) return 'w-full min-w-80';
  switch (type) {
    case 'address':
    case 'location':
      return 'w-full min-w-[22rem]';
    case 'textarea':
    case 'code':
    case 'json':
      return 'w-full min-w-80';
    case 'lookup':
    case 'master_detail':
    case 'user':
      return 'w-full min-w-72';
    case 'multiselect':
    case 'tags':
    case 'checkboxes':
      return 'w-full min-w-64';
    case 'select':
    case 'status':
    case 'date':
    case 'datetime':
      return 'w-full min-w-56';
    // objectstack#36023 — a typed input starts as wide as its cell and grows
    // to the right with its text (`InCellTextInput`).
    case 'text':
    case 'email':
    case 'phone':
    case 'url':
    case 'number':
    case 'currency':
    case 'percent':
      return 'w-full';
    default:
      return 'w-full min-w-40';
  }
}

/** objectstack#35689 — no record waits in its group. */
const NO_HELD_RECORDS: ReadonlySet<string> = new Set();

/**
 * The export block a grid over an object that declares none is read as
 * (objectstack#39475, the grid half of the list ruling): every member unset,
 * so the menu offers the default formats, `csv` and `json`, and every other
 * member keeps its own default, exactly as `plugin-list`'s list view reads an
 * absent block. Who may export is not this block: it is the object's export
 * verdict, `objectExportOffered`, which carries the caller's `allowExport`
 * grant through the server's effective `export` operation.
 *
 * Platform screens that compose a grid for their own purposes write
 * `exportOptions: { formats: [] }` on the node they build, so only the
 * author-placed table gains the entry. A grid that names no object keeps the
 * old reading: export only where the block is declared. Frozen, so no reader
 * can write into the shared default.
 */
const UNDECLARED_EXPORT_OPTIONS: Readonly<ListViewExportOptions> = Object.freeze({});

export const ObjectGrid: React.FC<ObjectGridComponentProps> = ({
  schema,
  dataSource,
  onEdit,
  onDelete,
  rowOperations: hostRowOperations,
  rowAdornment,
  recordLinkAdornment,
  hostCells,
  rowTint,
  rowOpensRecord,
  editingHeld,
  cellSelection: cellSelectionProp,
  headerMenu: hostHeaderMenu,
  onColumnHide: hostOnColumnHide,
  onColumnFilter: hostOnColumnFilter,
  openReferencedRecord,
  onBulkDelete,
  onBulkChangeOwner,
  bulkChangeOwnerOffered,
  onBulkMoveCompany,
  bulkMoveCompanyOffered,
  onRowSelect,
  onRowClick,
  onNavigate,
  onCellChange,
  onRowSave,
  onAddRecord,
  // The host-driven mode (`ObjectGridExternalPaginationProps`). Every one of
  // these was read out of `...rest` through an `as any` cast until #4277 gave
  // them a declaration; they are ordinary typed props now, and `rest` is gone
  // with them. Renamed on the way in only where the component already owns the
  // plain name (`data` is the fetched rows, `pageSize` the schema's).
  data: passedData,
  manualPagination: hostManualPagination,
  rowCount: hostRowCount,
  page: hostPage,
  pageSize: hostPageSize,
  onPageChange: hostOnPageChange,
  onPageSizeChange: hostOnPageSizeChange,
  sort: hostSort,
  onSortChange: hostOnSortChange,
  search: hostSearch,
  onSearchChange: hostOnSearchChange,
  findParams: hostFindParams,
  onLoadMore,
  hasMoreRows,
  scrollRestoreKey,
  onColumnStateChange,
  objectFields: hostObjectFields,
  showRowNumbers: hostShowRowNumbers,
  onColumnSummaryChange,
  residentSummaryRow,
  cardFace: hostCardFace,
  cardFields: hostCardFields,
  cardTitleField: hostCardTitleField,
  rowRecordLink,
  cardShowsEveryField,
  rowActionsPlacement: hostRowActionsPlacement,
  summaryRowLead,
  onColumnSummaryPick,
  summaryPickFields,
  onResidentSummaryRowChange,
  onRowGroupsChange,
  hostedFetch,
  bulkDialogHost,
}) => {
  const [data, setData] = useState<any[]>([]);
  // objectstack#36290 — the field change-history card a cell's context menu
  // opened: which record and field, and where. Ephemeral, like the menu.
  const [fieldHistoryAt, setFieldHistoryAt] = useState<
    { recordId: string; field: string; x: number; y: number } | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  // Tenant default currency (ADR-0053) backstops amount cells that lack a code.
  const { currency: tenantCurrency } = useLocalization();
  // The one date/number locale resolver: tenant regional default → active UI
  // language → 'en' (objectui#4272). Read unconditionally at component level.
  const displayLocale = useDisplayLocale();
  const { t, language: uiLanguage } = useGridTranslation();
  const { t: tRange } = useGridRangeTranslation();
  const { fieldLabel: resolveFieldLabel, fieldOptionLabel: resolveFieldOptionLabel, translateOptions, actionLabel: resolveActionLabel } = useSafeFieldLabel();
  const localizeActionTexts = useActionTextLocalizer();
  // The session's object metadata (objectui#12105) — what a promoted bulk
  // action's `objectOverride` param resolves against, as on the record page.
  // The CONTEXT VALUE is closed over, never a snapshot of its `objects`
  // getter, which reads the live cache at call time.
  const metadata = useMetadata();
  // Starts from the definition the data source already holds, so rows a list
  // hands down paint once: without it a phone card drew its status a frame
  // later and grew, moving the cards below it (objectstack#39768).
  // A grid turned to another object starts over the same way, and never draws
  // its rows by the last object's definition.
  const heldDefinition = () => (schema.objectName ? dataSource?.peekObjectSchema?.(schema.objectName) : undefined) ?? null;
  const [objectSchema, setObjectSchema] = useState<any>(heldDefinition);
  const [definitionOf, setDefinitionOf] = useState(schema.objectName);
  if (definitionOf !== schema.objectName) {
    setDefinitionOf(schema.objectName);
    setObjectSchema(heldDefinition());
  }
  // The inline-data schema read failed (the non-inline load says so through
  // `error`). Read only by the undeclared-name warning's readiness below, so a
  // failed read reports the names instead of dropping them silently.
  const [objectSchemaReadFailed, setObjectSchemaReadFailed] = useState(false);
  const [windowCardView, setUseCardView] = useState(false);
  // The card rows: a phone's window, or a host that asks for them
  // (`cardFace`, objectstack#36149).
  const useCardView = windowCardView || !!hostCardFace;
  // objectstack#28434 — the record URL a row links to, for its context menu's
  // "Open in new tab": the host's own builder, the one `LinkCell` draws the
  // row's anchor from.
  const recordLinkHost = useRelatedRecordActions();
  const [refreshKey, setRefreshKey] = useState(0);
  // Optimistic concurrency for the default inline-edit saves (objectui#12292).
  // Per record, the version this grid's last landed write returned — see
  // `rowVersionToSend`. It lives as long as this grid does.
  const writtenVersionsRef = React.useRef(new Map<string, WrittenRowVersion>());
  // The conflict a 409 opened, on the record surfaces' own dialog, and the
  // resolver of the save that is awaiting the user's choice.
  const { t: tDetail } = useDetailTranslation();
  const [rowConflict, setRowConflict] = useState<ConcurrentUpdateConflict | null>(null);
  const rowConflictDecisionRef = React.useRef<((choice: RowConflictChoice) => void) | null>(null);
  // A grid torn down mid-conflict settles it as Cancel, so the awaiting save
  // never hangs.
  useEffect(() => () => rowConflictDecisionRef.current?.('cancel'), []);
  // objectstack#35685 — the move of a state-machine field a list cell asks to
  // confirm first, and the answer the cell's commit is waiting on. A grid torn
  // down meanwhile answers no, so nothing is written.
  const [stateChange, setStateChange] = useState<StateChangeConfirm | null>(null);
  const stateChangeDecisionRef = React.useRef<((confirmed: boolean) => void) | null>(null);
  useEffect(() => () => stateChangeDecisionRef.current?.(false), []);
  // objectstack#35928 — the flows the pending move would start, named under
  // the confirm's sentence by the reader the record page's confirm shares.
  const stateChangeStarts = useRecordUpdateStarts(stateChange?.ask ?? null);
  // objectstack#35685 — the rows a select-first save redrew in place, per
  // record id. Each applies while the grid still holds the row object it was
  // saved from (`RowPatch.base`); the next load's rows replace them.
  const [rowPatches, setRowPatches] = useState<ReadonlyMap<string, RowPatch>>(new Map());
  const patchedRowsCacheRef = React.useRef(new WeakMap<any[], { patches: ReadonlyMap<string, RowPatch>; rows: any[] }>());
  // objectstack#35685 — the select-first saves Undo can still take back
  // (`./objectGridCellUndo`), and what an undo reads when it runs, which may
  // be well after the render that offered it: the patches over the rows,
  // which `writeRowInPlace` sets together with the state it renders from.
  const cellUndoRef = React.useRef(createCellUndoStack());
  const rowPatchesRef = React.useRef(rowPatches);
  // objectstack#35689 — the records a select-first save moved to another
  // group while the reader is still on their row: each stays in the group it
  // was read in, counted and summed there, until a cell of another row is
  // selected. Then the groups are read again (`regroupNonce`), and a grid
  // that buckets in the browser buckets the saved row. Any other save is in
  // the figures at once (`savedFigureNonce` re-asks the server's headers).
  const [heldInGroup, setHeldInGroup] = useState<ReadonlySet<string>>(NO_HELD_RECORDS);
  const heldInGroupRef = React.useRef(heldInGroup);
  const [regroupNonce, setRegroupNonce] = useState(0);
  const [savedFigureNonce, setSavedFigureNonce] = useState(0);
  const leaveHeldRows = useCallback((selectedRecordId: unknown) => {
    const held = heldInGroupRef.current;
    const stay = selectedRecordId === undefined || selectedRecordId === null ? undefined : String(selectedRecordId);
    if (held.size === 0 || (held.size === 1 && stay !== undefined && held.has(stay))) return;
    const next = stay !== undefined && held.has(stay) ? new Set([stay]) : NO_HELD_RECORDS;
    heldInGroupRef.current = next;
    setHeldInGroup(next);
    setRegroupNonce((n) => n + 1);
  }, []);
  const [showExport, setShowExport] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [rowHeightMode, setRowHeightMode] = useState<RowHeightMode>(resolveRowHeightMode(schema.rowHeight));
  const [selectedRows, setSelectedRows] = useState<any[]>([]);
  // objectstack#35883 — a phone's cards select by a long press (or the page's
  // 「⋮ More」 → 「Select」): while this is on, a tap on a card adds or removes
  // it instead of opening the record, and each card shows a tick.
  const [cardSelecting, setCardSelecting] = useState(false);
  const [selectAllMatching, setSelectAllMatching] = useState(false);
  // Bumped to tell the underlying table to drop its internal checkbox selection.
  // The table owns that state, so clearing our `selectedRows` alone would leave
  // the checkboxes ticked (toolbar gone, rows still visibly selected).
  const [selectionResetKey, setSelectionResetKey] = useState(0);
  const [totalMatching, setTotalMatching] = useState<number | undefined>(undefined);
  const [activeBulkDef, setActiveBulkDef] = useState<BulkActionDef | null>(null);
  useBulkDialogOpenReport(bulkDialogHost?.onOpenChange, !!activeBulkDef);
  const [activeBulkRows, setActiveBulkRows] = useState<any[]>([]);
  // Selected records the def's `visible` excluded (#3067) — shown in the
  // dialog so a run over fewer records than the user picked says so.
  const [activeBulkSkipped, setActiveBulkSkipped] = useState(0);
  // Selected records left out because the caller does not own them (ADR-0148 D2).
  const [activeBulkNotOwned, setActiveBulkNotOwned] = useState(0);
  const lastFindParamsRef = React.useRef<Record<string, unknown> | null>(null);
  // Grouped view paginates whole groups (groups stay intact, never split across
  // pages). Defaults to the schema page size, falling back to the display
  // default the spec declares (objectui#9853) — here counted in groups.
  const [groupedPage, setGroupedPage] = useState(1);
  const [groupedPageSize, setGroupedPageSize] = useState<number>(
    resolvePageSize(schema, DEFAULT_DISPLAY_PAGE_SIZE),
  );

  // The row-height sync (`./objectGridRowHeight`), run here in hook order.
  useObjectGridRowHeightSync({ schema, rowHeightMode, setRowHeightMode });

  // Column state persistence: the seed, the external sync and the save, in
  // hook order (`./objectGridColumnState`).
  const { columnState, saveColumnState } = useObjectGridColumnState({ schema, onColumnStateChange });

  // objectstack#33230 — the inline primary row actions fold into the row's
  // "⋮" menu while the table overflows its scroll box with them, so the
  // pinned Actions column never widens over a data column for them
  // (`./objectGridInlineActionFold`). Read off the flat table's scroll box;
  // read afresh when the rows or the columns change.
  const inlineActionFold = useInlineRowActionFold(data, JSON.stringify([schema.columns ?? null, columnState ?? null]));

  // Pull to refresh and the card-view breakpoint, in hook order (`./objectGridMobile`).
  const { pullRef, isRefreshing, pullDistance } = useObjectGridMobile({
    schema, dataSource, setRefreshKey, setUseCardView,
  });

  // objectstack#35554 — a grid inside a list page's page column (`./listPageScope`)
  // draws no row-end control; any other host (a related list, a page block, the
  // record drawer) keeps it. Every grid draws the same selection bar
  // (objectstack#35678).
  const [gridRoot, setGridRoot] = useState<HTMLDivElement | null>(null);
  const setRootRef = useCallback((el: HTMLDivElement | null) => {
    setGridRoot(el);
    (pullRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
  }, [pullRef]);
  const listPageGrid = useIsListPageGrid(gridRoot);

  // `passedData` — data handed down directly (from ListView) — is destructured
  // from props above.

  // Resolve bound data if 'bind' property exists
  const boundData = useDataScope(schema.bind);

  // Get data configuration (supports both new and legacy formats)
  const rawDataConfig = getDataConfig(schema);
  // Memoize dataConfig using deep comparison to prevent infinite loops
  const dataConfig = React.useMemo(() => {
    // If we have passed data (highest priority), treat it as value provider
    if (passedData && Array.isArray(passedData)) {
        return {
            provider: 'value',
            items: passedData
        };
    }

    // If we have bound data, it takes precedence as inline value
    if (boundData && Array.isArray(boundData)) {
        return {
            provider: 'value',
            items: boundData
        };
    }
    return rawDataConfig;
  }, [JSON.stringify(rawDataConfig), boundData, passedData]);
  
  const hasInlineData = dataConfig?.provider === 'value';

  // External (parent-driven) server pagination. When a host like ListView fetches
  // the data itself, it passes the current window down as `data` AND hands us the
  // real match total + page controls. We must forward those straight to DataTable
  // instead of client-slicing the window — otherwise the footer would report
  // "pages = window / pageSize" and records beyond the window stay unreachable
  // (objectstack-ai/objectstack#2212). `data` is a prop, and so are these — all declared on
  // `ObjectGridExternalPaginationProps` since #4277.
  const externalManualPagination =
    hostManualPagination === true &&
    typeof hostRowCount === 'number' &&
    typeof hostOnPageChange === 'function';

  // Extract stable primitive/reference-stable values from schema for dependency arrays.
  // This prevents infinite re-render loops when schema is a new object on each render
  // (e.g. when rendered through SchemaRenderer which creates a fresh evaluatedSchema).
  // The `?? schema.objectName` tail is NOT the shared rung repeated: it stands
  // in for the old `'object' in dataConfig` test, i.e. this site's own coercion
  // of the OFF-CONTRACT `data: { provider: 'object' }` that carries no `object`
  // (`ViewDataSchema` declares it required). Kept because this name gates the
  // permission verdicts below — see the note at `inlineEditable`.
  const objectName = resolveRecordSourceObjectName(schema, dataConfig) ?? schema.objectName;
  /**
   * The field catalogue this grid answers field-type questions from
   * (objectui#10657): its own object definition once that read has landed,
   * the catalogue a host handed down (`objectFields`) until then.
   *
   * ⚠️ Only the field reads that decide how a column DRAWS and whether it is
   * MASKED go through this — the column builders, the masked flag, the client
   * export, the grouping, the mobile card. Everything that needs the whole
   * definition (actions, `highlightFields`, the default-column policy) still
   * waits for `objectSchema`, exactly as before.
   */
  const objectFields: Record<string, any> | undefined =
    objectSchema?.fields ?? hostObjectFields ?? undefined;
  // objectstack#45521 — what a column's field is for, said on its header.
  const describeColumn = useCallback((name: string): string | undefined => {
    const description = objectFields?.[name]?.description;
    return typeof description === 'string' && description ? description : undefined;
  }, [objectFields]);
  /**
   * Are this grid's OBJECT field types still unknown (objectui#10657, which
   * folded objectui#10706)? True while an object definition is expected (an
   * object to ask about, and a data source that can answer `getObjectSchema`)
   * and no catalogue is in hand: the read is in flight, or it failed, which
   * the inline path swallows as non-fatal. Rows a host hands down paint inside
   * that window, so every untyped column is WITHHELD until it closes, and for
   * good if it never does (`isWithheldGridColumn`). With no `getObjectSchema`
   * there is nothing to wait for, and the authored column types are all this
   * grid will ever know.
   */
  const objectTypesPending =
    !!objectName && typeof dataSource?.getObjectSchema === 'function' && !objectFields;
  // [objectstack#3391] Server-resolved effective API operation set for this object
  // (/me/permissions `apiOperations`). The Export entries and handler AND their
  // gate with this through `objectExportOffered` below — a missing set
  // (unrestricted object / old backend / no provider) keeps the current behavior. The frontend consumes the effective
  // set the server resolved; it never reads the raw `apiMethods`.
  const perms = usePermissions();
  const { getObjectApiOperations } = perms;
  const effectiveApiOps = objectName ? getObjectApiOperations(objectName) : undefined;
  // [#4096] The CURRENT PRINCIPAL's write verdict on this object, the same
  // source the toolbar's `can(obj, 'create')` reads (`/me/permissions`
  // `allowEdit` / `allowDelete`). `effectiveApiOps` above cannot stand in for
  // it: that set is the object's API exposure surface and is identical for
  // every account, so the row kebab and the bulk bar used to fail open for a
  // read-only principal. Undefined when no object name is resolved (element
  // data source), which leaves the affordance verdict untouched.
  //
  // [objectui#12082] Every object-level verdict this grid renders — the row
  // kebab's Edit / Delete, the bulk bar's Delete, in-place editing and the
  // add-record row — is a row of the affordance-to-grant map, resolved by
  // `resolveAffordance` from `@object-ui/core` against this one source: the
  // object's `managedBy` / `userActions`, the effective operation set and the
  // caller's grant, all asked of `objectName`. With no `objectName` (an element
  // or inline data source) nothing is asked and every verdict reads open.
  //
  // KEY COLLISION — the OBJECT's `userActions` block, and the only one these
  // verdicts can consume. `userActions` names two different shapes: on a VIEW
  // it is toolbar policy (`UserActionsConfigSchema` — `sort`/`search`/`filter`/
  // `refresh`/`rowHeight`/`addRecordForm`/`editInline`/`buttons`, which rejects
  // `edit` BY NAME), on an OBJECT it is the CRUD-predicate block `edit`/
  // `delete`/`create` carrying `visibleWhen`/`disabledWhen`. Only the object
  // block means anything to the map's rows — or to `listViewPredicates` at the
  // `$select` read below, which carries the full measurement. So the source
  // stays `objectSchema`-only and must never gain the VIEW's `userActions` as a
  // fallback: that is the shadowing this grid was fixed for (maintainer ruling
  // of 2026-08-20 on objectui#5240, Q3=B). Pinned by
  // `__tests__/gridNonAuthorKeys.test.tsx`.
  const affordanceSource = { objectSchema: objectSchema as SchemaLike | null | undefined, objectName, perms };
  const rowEditVerdict = resolveAffordance('rowEdit', affordanceSource);
  // objectstack#40996 — a caller with no `delete` grant on an object with an
  // owner's delete door (the platform's tasks and notes) is offered Delete on
  // the rows they own, through that door: the `rowDeleteOwn` row of the map.
  // The door is not the data door, so the generic `rowDelete` verdict stands
  // in for it as open, `deleteRowsOwned` below narrows it to the caller's own
  // rows, and the record-level explain verdict (which answers the DATA door's
  // delete, refused to this caller) is not asked for delete at all.
  //
  // ADR-0148 D2 — a caller whose whole say is `allowDeleteOwn` is offered it on
  // the rows they own too, through the data door: there the record-level
  // verdict answers for this caller, and is asked as for any other Delete.
  const ownDelete = ownRowDeleteOf('rowDeleteOwn', { ...affordanceSource, userId: perms.userId });
  const deletesThroughOwnDoor = ownDelete?.through === 'door';
  const rowDeleteVerdict = ownDelete?.verdict ?? resolveAffordance('rowDelete', affordanceSource);
  // …and the narrowing to the caller's own rows rides the host's per-row
  // channel (`rowOperations`, objectui#8674), an intersection with it: a row
  // someone else owns offers no Delete. The bulk Delete runs every selected
  // row through the door, which refuses any row the caller does not own and
  // the summary names it; on the grant it leaves those rows out before it asks
  // (`dispatchBulkAction` below).
  const rowOperations = ownDelete
    ? (row: any): ObjectGridRowOperations | null | undefined => {
        const host = hostRowOperations?.(row);
        return ownDelete.owns(row) ? host : { ...host, delete: false };
      }
    : hostRowOperations;
  // [#5148] …and the same verdict for `create`, the third face of the shape.
  // Its two siblings above have carried the principal's own grant since #4096
  // while the inline add-record row below rode on the author-declared
  // `operations.create` ALONE — a flag that says whether the affordance was
  // WIRED, never a permission grant. One component therefore answered "may
  // this user create records here?" two opposite ways on the same screen: the
  // toolbar's New button hid itself for a principal with no grant, while the
  // add row underneath stayed live and walked that user through a write it
  // already knew the server would 403. Resolved here beside its siblings so
  // the three read as one block rather than drifting apart again.
  const addRowGranted = resolveAffordance('gridAddRow', affordanceSource).allowed;

  // [objectstack#35619] The object's export verdict, read by every export entry
  // this grid draws — the toolbar's Export menu, its handler and the table's own
  // CSV button. `isObjectExportOffered` (`@object-ui/core`) folds the object's
  // `userActions.exportCsv` over its `managedBy` default (`false` hides every
  // format) with the server's effective `export` operation, so neither half is
  // spelled here. It describes the OBJECT, from `objectSchema` alone, and is not
  // a grant: who may export is the permission set's `allowExport`, which reaches
  // this grid through the effective operation set. With no object definition in
  // hand the bucket default applies, which offers export in every bucket.
  const objectExportOffered = isObjectExportOffered(
    objectSchema as SchemaLike | null | undefined,
    effectiveApiOps,
  );

  // [#5143] Whether THIS principal may edit THIS object's rows in place — the
  // single verdict behind every inline-edit affordance this grid renders
  // (`editable`, the cell editor, and the save/cancel column that serves them).
  //
  // `permissionUpdate` above was resolved for the row kebab and consumed by
  // nothing else, while the inline-edit props read `schema.editable` raw. That
  // left one component answering "may this user write these records?" two
  // opposite ways on the same rows: the kebab hid Edit for a read-only
  // principal, and a declaratively-authored `object-grid` block carrying
  // `editable: true` dropped that same principal straight into editable cells,
  // to be stopped only by the server's 403. No data ever landed (the server
  // gate is solid) — the cost was a round-trip the UI guaranteed would fail.
  //
  // #4647 closed the ListView door with this exact conjunction (PR #5145,
  // `inlineEditOffered`); the SDUI-authored grid schema is a SECOND, independent
  // door into the same state that never passes through ListView. Spelling the
  // gate identically here is what keeps the two from drifting: the object's
  // resolved affordance — ADR-0103 bucket ∧ `userActions.edit` ∧ the server's
  // effective API operations (objectstack#3391/objectstack#3546), which is what `isObjectInlineEditable`
  // names — AND the current principal's own grant (#4096).
  //
  // Fail-open, like every sibling gate in this file. `can()` answers `true`
  // with no `PermissionProvider`, and `isObjectInlineEditable` resolves the
  // default-writable bucket for a null/absent object schema, so a standalone
  // embed, the Studio designer, and a pure inline-data grid with no object
  // semantics at all keep today's behavior. The narrowing only ever engages
  // where there IS an object to have a verdict about.
  const objectInlineEditable = resolveAffordance('listInlineEdit', affordanceSource).allowed;

  // [#5143] The authored request ∧ the verdict — resolved ONCE and read by all
  // three inline-edit props below (`editable`, `renderCellEditor`, and the
  // save/cancel `rowActions` column). Three sites re-deriving `schema.editable`
  // is how they came to disagree in the first place; one name is what keeps a
  // future prop from being added on the raw key again.
  //
  // The authored key stays the gate's left half, so this narrows and never
  // widens: no verdict can turn inline editing ON for a grid that did not ask
  // for it.
  //
  // When ListView owns this grid it has already ANDed its own copy of this
  // conjunction into the `editable` it hands down (#4647 / PR #5145), so on
  // that path the second application is idempotent — A ∧ B, then ∧ B again.
  // The two are NOT the same predicate everywhere, though, and the difference
  // runs in the safe direction: ListView reads `schema.objectName`, while
  // `objectName` here is `dataConfig.object ?? schema.objectName`. A grid whose
  // object identity arrives only through its data config (`{ provider:
  // 'object', object: … }`, no top-level `objectName`) falls through ListView's
  // `schema.objectName ? … : true` branch OPEN and is judged solely here. This
  // gate is therefore the only one on that shape, not a redundant copy of
  // ListView's — verified rather than assumed, since "it's already gated
  // upstream" is exactly the reasoning that left this door open to begin with.
  const inlineEditable = (schema.editable ?? false) && objectInlineEditable;

  // objectstack#36270 — the select-first cell model is how a grid that renders
  // editable edits, wherever it is drawn: a click selects a cell, double-click,
  // Enter or typing opens its editor, and each committed cell saves on its own,
  // with no pending-changes bar and no "Save All" (the model `ListView` and the
  // related tab ask for by name, objectstack#35684). A grid that renders
  // read-only keeps click-to-open. A host's `cellSelection` asks for the model
  // on a read-only grid too (`ListView`); there is no opting out of it on an
  // editable one (objectstack#35827 retired the staged model).
  const hostCellSelection = cellSelectionProp === true || inlineEditable;

  // When the consumer wired onEdit/onDelete callbacks but the view schema
  // omits an explicit `operations` block, default to allowing those actions.
  // This gives every main list a Row actions kebab out of the box without
  // forcing every view JSON to declare operations: { update: true, delete: true }.
  const explicitOperations = 'operations' in schema ? schema.operations : undefined;
  const operations = explicitOperations ?? {
    update: !!onEdit,
    delete: !!onDelete,
  };
  // Row actions can declare 'edit' / 'delete' as canonical strings — they
  // SELECT the native Edit/Delete entries inside what `operations` allows
  // (objectui#9819: `operations` is the ceiling), so the dropdown surfaces
  // native entries (with proper icons) and
  // routes them to onEdit / onDelete instead of the generic action runner
  // (which has no 'edit' handler and a parameter-shape mismatch for 'delete').
  //
  // [objectui#10083] Whether the list was DECLARED is its own signal, read
  // before the `[]` below erases it: `rowActions` narrows the generic
  // Edit/Delete to the canonical names it carries only when the view declared
  // it; an absent list keeps the default (see `resolveRowCrudAffordances`).
  const rowActionsDeclared = Array.isArray(schema.rowActions);
  const rowActionsList: string[] = Array.isArray(schema.rowActions) ? schema.rowActions : [];
  /**
   * NON-AUTHOR SURFACE — `rowActionDefs` is deliberately absent from
   * `GRID_QUERY_INPUTS` (`index.tsx`), by the maintainer ruling of 2026-08-19
   * on objectui#5091. Both cast reads on the line below are therefore
   * DELIBERATE, not missed.
   *
   * That ruling KNOWINGLY REVERSES one line of the 2026-08-18 ruling on the
   * same card, which had sent this key INTO the manifest as the "symmetric
   * partner" of the declared `bulkActionDefs`. The symmetry premise did not
   * survive measurement, and the reversal was flagged and accepted on the
   * record:
   *
   *   - The PRODUCER derives it. `app-shell/src/views/ObjectView.tsx:1968`
   *     builds this key from `objectDef.actions` filtered by
   *     `actionRendersAt(action, 'record_row')`, then localizes each def — see its
   *     own docblock there. Twenty lines below it, `bulkActionDefs` is passed
   *     STRAIGHT THROUGH from the view author. The two keys are asymmetric by
   *     construction: one is computed for the grid, the other is authored.
   *   - The contract refuses it. `ComponentPropsMap['object-grid']`
   *     (`@objectstack/spec@17`) is a `strictObject` that accepts
   *     `bulkActionDefs` and answers `unrecognized_keys` for THIS key, so an
   *     author who took a published offer could not save the document.
   *   - `@object-ui/types`' `ObjectGridSchema` declares `bulkActionDefs` and no
   *     `rowActionDefs` — which is why this read is a cast in the first place.
   *
   * The AUTHORED way to put an action on a row is unchanged and stays declared:
   * `locations: ['record_row']` on the object's own action, plus the legacy
   * `rowActions` name list (`GRID_QUERY_INPUTS`, `index.tsx:190`) that the fold
   * below resolves against the object. Both halves — unlisted here, rejected
   * there — are pinned by `__tests__/gridNonAuthorKeys.test.tsx`, together with
   * the read itself, so this exemption cannot decay into a silent drop.
   */
  const rowActionDefsList: any[] = Array.isArray((schema as any).rowActionDefs) ? (schema as any).rowActionDefs : [];
  const wantEditAction = rowActionsList.includes('edit');
  const wantDeleteAction = rowActionsList.includes('delete');
  // Legacy `rowActions` carry a bare action NAME, which the runner cannot
  // execute on its own — resolve each against the object's declared actions so
  // it dispatches as a real def (and so a name that duplicates an existing
  // `record_row` def stops rendering a dead twin of it). A name the object does
  // not declare draws nothing and is reported below, in development. See
  // `resolveLegacyRowActions` for the full rationale (objectui#2960).
  const { defs: foldedRowActionDefs, undeclared: undeclaredRowActions } = resolveLegacyRowActions({
    rowActions: rowActionsList.filter(a => a !== 'edit' && a !== 'delete'),
    rowActionDefs: rowActionDefsList,
    objectActions: (objectSchema as any)?.actions,
  });
  // objectstack#36494 — the row's menus list the actions the object's record
  // scope arrangement (`actionLayout.record`, as served) names first, in its
  // order, then the rest as before (`./rowActionArrangement`). Keyed on the
  // arm's content so an unchanged arm hands the menus the same defs.
  // objectstack#36820 — an arrangement the host has staged for the object (the
  // design mode's, before it is saved) replaces the served one whole, as the
  // page header reads it (`./stagedActionLayout`).
  const stagedActionLayout = useStagedActionLayout(objectName);
  const recordArm = stagedActionLayout ? stagedActionLayout.record : (objectSchema as any)?.actionLayout?.record;
  const recordArmKey = JSON.stringify(recordArm ?? null);
  const resolvedRowActionDefs = useMemo(() => rankRowActionDefs(foldedRowActionDefs, JSON.parse(recordArmKey)), [foldedRowActionDefs, recordArmKey]);
  // Honor the object's resolved CRUD affordance: the ADR-0103 lifecycle bucket
  // (`managedBy`), the `userActions.edit`/`delete` override — explicit `false`
  // opts out of the generic row Edit/Delete (e.g. sys_environment ships a
  // dedicated Rename + cascade-Delete instead, and the generic entries would
  // duplicate them) — and [objectstack#3720] the server's effective API operation set, so
  // the row kebab never offers an update/delete the server would reject.
  // `operations` above only says whether the CONSUMER wired the affordance; it
  // is not a permission grant, which is why the object verdict is ANDed here
  // rather than assumed to have been applied upstream.
  // [#4096] …and neither is `apiOperations`, which describes the OBJECT, not
  // the caller — so the principal's own `allowEdit` / `allowDelete` is ANDed on
  // top, matching the toolbar and the record header on the very same screen.
  // [objectui#12082] Those object layers arrive as the map's `rowEdit` /
  // `rowDelete` verdicts (`affordanceSource` above); this call adds the row
  // wiring on top of them.
  //
  // Resolved HERE, above the error / loading early returns, rather than beside
  // the row-actions column it feeds: the record-level layer below is a hook and
  // may not sit behind a conditional return.
  const { canEdit, canDelete, objectCanDelete, editPredicates, deletePredicates, objectDeletePredicates } = resolveRowCrudAffordances({
    operationsUpdate: operations?.update,
    operationsDelete: operations?.delete,
    wantEditAction,
    wantDeleteAction,
    rowActionsDeclared,
    hasOnEdit: !!onEdit,
    hasOnDelete: !!onDelete,
    // The object's `managedBy` / `userActions` reach these two verdicts through
    // `affordanceSource.objectSchema` above — see the KEY COLLISION note there.
    edit: rowEditVerdict,
    delete: rowDeleteVerdict,
  });
  // [#4296] …and neither of those describes the ROW. `allowEdit` is the
  // principal's verdict on the OBJECT; `writeScope`, the sharing model and RLS
  // narrow it per record, so everything above fails OPEN for every row the
  // principal does not own — the kebab offered Edit/Delete on rows the server
  // answers 403 for, while the record detail header (which has ANDed the
  // record-grained verdict since objectstack#3821) correctly hid both on the
  // very same record. One batched explain call per (object, operation) for the
  // rows on screen answers it for the whole page; rows with no answer keep the
  // object-level verdict (see `useRecordCrudVerdicts` — fail open, never
  // over-hide).
  const pageRecordIds = useMemo(
    () => Array.from(new Set(
      data.map(rowRecordId).filter((id) => id != null).map((id) => String(id)),
    )),
    [data],
  );
  // objectstack#27365 — the inline cells ask the same `update` question about
  // the same rows, so an editable grid whose kebab offers no Edit still asks
  // it: one batched probe, read by both, never a second one.
  // objectstack#45546 — so does a view's bulk field update, offered and run by
  // the selected records' answers, on a grid that may wire no row Edit at all.
  const offersBulkUpdate = rowEditVerdict.allowed
    && Array.isArray(schema.bulkActionDefs)
    && schema.bulkActionDefs.some((def: BulkActionDef) => def?.operation === 'update');
  const recordVerdict = useRecordCrudVerdicts({
    objectName,
    recordIds: pageRecordIds,
    update: canEdit || inlineEditable || offersBulkUpdate,
    delete: canDelete && !deletesThroughOwnDoor,
    // objectstack#35684 — select-first cells read `update` only when the
    // reader acts on one, so they ask when a cell is first selected
    // (`onCellSelect` below); an editable grid is always select-first
    // (objectstack#35827), so nothing is asked on mount.
  });

  // objectstack#35684 — what the select-first table asks about a cell when
  // the reader acts on it: why it opens no editor (the field, the grid, the
  // object, an approval lock, the record — `cellReadOnlyKind`), what typing
  // does there and what pasted text stands for. `null` without the host's
  // ask, so every other grid keeps the table it had.
  //
  // objectstack#36911 — the row menu reads the same locks (the data layer's one
  // lock read, ADR-0162 D9): a locked row offers no Edit. A closed row offers
  // no Delete either, whichever record's state closed it (ADR-0162 D6).
  // Under an approval, Delete stays for a record held by its own approval: the
  // server deletes it and cancels its request. objectstack#37231 — a
  // master-detail line held because its MASTER is held (the read's
  // `lockSource: 'master'`) offers no Delete: the detail-row lock hook refuses
  // it with `RECORD_LOCKED`.
  // So the hook also runs on a grid whose rows offer Edit or Delete. It still
  // reads nothing until it is asked: by a cell being selected, or by a row's
  // actions being reached for (`demandRowActions` below).
  const rowMenuReadsLocks = (canEdit && !!onEdit) || (canDelete && !!onDelete);
  const approvalLocks = useRowApprovalLocks(hostCellSelection || rowMenuReadsLocks ? objectName : undefined);
  /**
   * objectstack#36911 — what reaching for a row's actions asks
   * (`RowActionMenuProps.onActionsDemand`, objectstack#34208): the
   * record-grained verdicts, and the approval locks of the rows on screen in
   * one read (objectstack#35795), never on first paint. A repeat call is free:
   * the hook asks only ids it has not asked yet.
   */
  const requestRecordVerdicts = recordVerdict.requestVerdicts;
  const probeApprovalLocks = approvalLocks.probe;
  const demandRowActions = useCallback(() => {
    requestRecordVerdicts();
    if (rowMenuReadsLocks) probeApprovalLocks(pageRecordIds);
  }, [requestRecordVerdicts, probeApprovalLocks, rowMenuReadsLocks, pageRecordIds]);
  // objectstack#35956 — a cell change that makes other fields required asks
  // for them first, and saves them with it (`./objectGridRequiredPrompt`).
  const fieldLabelOf = (field: string): string => {
    const declared = objectFields?.[field]?.label;
    const fallback = typeof declared === 'string' && declared.length > 0 ? declared : field;
    return columnHeaderOf(field) ?? (objectName ? resolveFieldLabel(objectName, field, fallback) : fallback);
  };
  const requiredPrompt = useCellRequiredPrompt({
    objectName,
    objectSchema,
    objectFields,
    perms,
    labelOf: fieldLabelOf,
    translateOptions,
    optionLabel: (field, code, fallback) => (objectName ? resolveFieldOptionLabel(objectName, field, code, fallback) : fallback),
    emptyText: t('grid.empty'),
    save: async (row, changes, startedOn) => {
      const rows = loadedRowsRef.current.data;
      const id = resolveRecordId(row);
      const index = rows.findIndex((r: any) => r === row || (id != null && String(resolveRecordId(r)) === String(id)));
      // A row no longer loaded (the list re-read under the open dialog) has
      // no index to hand a host's `onRowSave`; the dialog says the save failed
      // rather than guessing one.
      if (index < 0) throw new Error(t('table.saveFailed'));
      await (onRowSave ?? defaultRowSave)(index, changes, row, ...(startedOn === row ? [] : [startedOn]));
    },
    // The row is the view's projection; the prompt reads the keys it lacks.
    read: dataSource && objectName && typeof dataSource.findOne === 'function'
      ? async (row, keys) => {
          const id = resolveRecordId(row);
          if (id == null) return null;
          return dataSource.findOne(objectName, String(id), { $select: keys });
        }
      : undefined,
  });
  // objectstack#35689 — the value is new only when what `describeCell`
  // answers from changed (the object, its fields, the reader's permissions,
  // a verdict or an approval lock landing, the language): the table asks the
  // selected cell's facts again on a new value, so one new on every render
  // would ask on every render. The commit question and the chip opener read
  // what this render holds through `latestCellHooks`.
  const gridEditable = schema.editable ?? false;
  const isRecordGone = (row: any) => recordIsGone(dataSource, objectName, rowRecordId(row));
  // objectstack#45404 — bound where the helpers a range write needs are in scope.
  const rangeSave = useGridRangeSave();
  const latestCellHooks = React.useRef({ requiredPrompt, askStateMove, openReferencedRecord, translateOptions, isRecordGone, saveRange: rangeSave.saveRange });
  React.useLayoutEffect(() => {
    latestCellHooks.current = { requiredPrompt, askStateMove, openReferencedRecord, translateOptions, isRecordGone, saveRange: rangeSave.saveRange };
  });
  // `relatedColumn`, resolved further down, for what a cell answers when asked.
  const relatedColumnRef = React.useRef<RelatedColumnResolver>(() => null);
  const opensReferencedRecords = !!openReferencedRecord;
  const savesRanges = !onRowSave && !!dataSource && !!objectName;
  // The host's predicate scope for the cell gate's lock predicates, as the
  // edit dialog binds it (objectstack#36806).
  const cellLockScope = usePredicateScope();
  const gridCellSelection = useMemo((): GridCellSelection | null => (hostCellSelection
    ? {
        describeCell: (row, columnKey) => {
          const fieldDef = objectFields?.[columnKey];
          const recordId = rowRecordId(row);
          // objectstack#35795 — read at call time, not from this render: an
          // edit that waited for the verdict is re-asked before the render
          // that publishes it.
          const recordUpdate = recordVerdict.current(recordId, 'update');
          const kind = cellReadOnlyKind({
            fieldDef,
            row,
            object: objectSchema,
            scope: cellLockScope,
            fieldWritable: !objectName || resolveFieldAffordance('listInlineEdit', perms, objectName, columnKey),
            gridEditable,
            editingHeld,
            objectEditable: objectInlineEditable,
            canUpdate: resolveAffordanceGrant('listInlineEdit', {
              objectSchema: objectSchema as SchemaLike | null | undefined,
              objectName,
              perms,
            }),
            // ADR-0162 — which lock holds the row: closed is said first.
            closedLocked: approvalLocks.closed(recordId),
            approvalLocked: approvalLocks.isLocked(recordId, row),
            recordUpdate,
          });
          // objectstack#35795 — while the row's lock or `update` verdict is on
          // its way, an edit waits for it rather than opening an editor the
          // answer may refuse.
          const reads = kind ? [] : [
            approvalLocks.settling(recordId),
            recordUpdate === undefined ? recordVerdict.settling() : null,
          ].filter((read): read is Promise<void> => read !== null);
          // objectstack#45404 — pasted text is read, and a copied value written,
          // with the option labels the reader sees.
          const options = objectName && Array.isArray(fieldDef?.options)
            ? latestCellHooks.current.translateOptions(objectName, columnKey, fieldDef.options)
            : null;
          const fromText = cellTextReader(fieldDef, options);
          // A related column is copied as its own field's cell reads.
          const toText = cellTextWriter(fieldDef ?? relatedColumnRef.current(columnKey)?.def, options, perms);
          const toToken = cellTokenWriter(fieldDef);
          const fromToken = cellTokenReader(fieldDef);
          const takes = cellTextTakes(fieldDef);
          const type = fieldDef?.type;
          return {
            readOnlyReason: kind ? readOnlyReasonText(kind, t) : null,
            ...(reads.length > 0 ? { checking: { text: t('grid.readOnlyReason.checking'), settled: Promise.all(reads) } } : {}),
            typing: inlineTyping(type),
            ...(type === 'boolean' || type === 'toggle' ? { toggles: true } : {}),
            // objectstack#36023 — a rating is set in place: digits, or a click on a star.
            ...(type === 'rating' ? { stars: ratingScaleOf(fieldDef) } : {}),
            ...(fromText ? { fromText } : {}),
            ...(toText ? { toText } : {}),
            ...(toToken ? { toToken } : {}),
            ...(fromToken ? { fromToken } : {}),
            ...(takes ? { textRefusal: tRange(takes) } : {}),
            ...(readOnlyOnEveryRecord(kind, fieldDef) ? { readOnlyColumn: true } : {}),
            // objectstack#36023 — a picker opens under the cell; a required
            // field refuses Backspace; a commit is judged by the form's rules.
            ...(inlineEditorPlacement(type) ? { editor: inlineEditorPlacement(type) } : {}),
            clearRefusal: clearRefusalText(fieldDef, columnKey, t),
            validate: (value) => cellValueRefusal(fieldDef, columnKey, value, t, { tenantCurrency, row }),
          };
        },
        onCellSelect: (row) => {
          // objectstack#35689 — a row held in its group is left. Keyed as
          // the save keys it (`resolveRecordId`).
          leaveHeldRows(row?._id ?? row?.id);
          recordVerdict.requestVerdicts();
          // objectstack#35795 — one lock read for the page, not one per row selected.
          approvalLocks.probe([rowRecordId(row), ...pageRecordIds]);
        },
        // objectstack#35685 — a move of a state-machine field is confirmed
        // before anything is written (`./objectGridStateConfirm`). A move that
        // needs fields filled asks for them first; that dialog is the
        // confirmation, so a state-machine move does not ask twice.
        confirmCommit: (row, columnKey, value, startedOn) => {
          const { requiredPrompt: prompt, askStateMove: askMove } = latestCellHooks.current;
          return prompt.ask(row, columnKey, value, () => askMove(row, columnKey, value), startedOn);
        },
        // objectstack#45404 — a block pasted into the list, or a range cleared.
        ...(savesRanges ? { saveRange: (write: GridRangeWrite) => latestCellHooks.current.saveRange(write, objectName) } : {}),
        // objectstack#45197 — a refused edit the table keeps goes with its record.
        isRecordGone: (row) => latestCellHooks.current.isRecordGone(row),
        // objectstack#36015 — a lookup cell's chip opens its record in place.
        ...(opensReferencedRecords
          ? {
              referenceCells: {
                isReferenceColumn: (columnKey: string) => opensReferenceInPlace(objectFields?.[columnKey]),
                openRecord: (target: string, recordId: string) =>
                  latestCellHooks.current.openReferencedRecord?.(target, recordId),
              },
            }
          : {}),
      }
    : null), [
    hostCellSelection, opensReferencedRecords, savesRanges, objectFields, objectSchema, objectName, perms,
    gridEditable, editingHeld, objectInlineEditable, approvalLocks, recordVerdict, pageRecordIds, t, tRange, leaveHeldRows, cellLockScope,
    tenantCurrency,
  ]);
  /** A state-machine field's value as the reader sees it. */
  function stateValueLabel(columnKey: string, value: unknown): string {
    return stateLabelOf(
      objectFields?.[columnKey]?.options,
      value,
      (code, fallback) => (objectName ? resolveFieldOptionLabel(objectName, columnKey, code, fallback) : fallback),
      t('grid.empty'),
    );
  }
  // objectstack#35685 — the state-machine confirm, the grid's next question
  // when the required-fields prompt has nothing to ask.
  function askStateMove(row: any, columnKey: string, value: unknown): Promise<boolean> | null {
    if (!isStateMachineField(objectSchema, columnKey)) return null;
    const labelOf = (v: unknown) => stateValueLabel(columnKey, v);
    const declared = objectFields?.[columnKey]?.label;
    const fallback = typeof declared === 'string' && declared.length > 0 ? declared : columnKey;
    const recordId = resolveRecordId(row);
    return askStateChange({
      field: columnHeaderOf(columnKey) ?? (objectName ? resolveFieldLabel(objectName, columnKey, fallback) : fallback),
      from: labelOf(row?.[columnKey]),
      to: labelOf(value),
      ...(objectName && recordId != null && recordId !== ''
        ? { ask: { object: objectName, recordId: String(recordId), changes: { [columnKey]: value } } }
        : {}),
    });
  }

  // The projection keys and the filter, sort, search and server-paging state,
  // read here in hook order (`./objectGridQueryInputs`).
  const {
    schemaFields,
    schemaColumns,
    carriesConcurrencyToken,
    rowColorField,
    groupingProjectionKey,
    predicateProjectionKey,
    filterScope,
    schemaFilterSource,
    schemaFilterRefusal,
    schemaFilter,
    schemaSort,
    schemaPagination,
    schemaPageSize,
    serverPage,
    setServerPage,
    serverPageSize,
    setServerPageSize,
    headerSort,
    setHeaderSort,
    setSearchTerm,
    hostOwnsSearch,
    querySearchTerm,
    searchFieldsKey,
  } = useObjectGridQueryInputs({ schema, objectName, externalManualPagination, hostSearch });

  // --- Inline data effect (synchronous, no fetch needed) ---
  useEffect(() => {
    if (hasInlineData && dataConfig?.provider === 'value') {
       // Only update if data is different to avoid infinite loop
       setData(prev => {
         const newItems = dataConfig.items as any[];
         if (JSON.stringify(prev) !== JSON.stringify(newItems)) {
            return newItems;
         }
         return prev;
       });
       setLoading(false);
    }
  }, [hasInlineData, dataConfig]);

  // --- Inline data: still fetch objectSchema for type-aware rendering ---
  // When data is inline (provider: 'value'), we skip the data fetch but still need
  // the object schema to resolve field types (lookup, select, currency, etc.) and
  // enable proper CellRenderer selection. Read again, in place, when definitions
  // changed on the server (objectstack#48074).
  const definitionsRevision = useDefinitionsRevision();
  useEffect(() => {
    if (!hasInlineData) return;
    if (!objectName || !dataSource) return;

    let cancelled = false;

    const fetchSchema = async () => {
      try {
        if (typeof dataSource.getObjectSchema !== 'function') return;
        const schemaData = await dataSource.getObjectSchema(objectName);
        if (!cancelled) {
          setObjectSchema((prev: unknown) => keepSameDefinition(prev, schemaData));
        }
      } catch (err) {
        // Schema fetch failure for inline data is non-fatal: the rows still
        // draw. An untyped column does NOT fall back to heuristic inference,
        // though: with no field types in hand it stays WITHHELD (drawn as the
        // mask, handled as masked), because it could be a `password` /
        // `secret` field — fail closed (objectui#10657, `objectTypesPending`).
        console.warn(`[ObjectGrid] Failed to fetch objectSchema for inline data (objectName: ${objectName}):`, err);
        if (!cancelled) setObjectSchemaReadFailed(true);
      }
    };

    fetchSchema();

    return () => { cancelled = true; };
  }, [hasInlineData, objectName, dataSource, definitionsRevision]);

  // The grouping decisions: masked-key refusal, server grouping, the two
  // grouping refusals and the fetch window (`./objectGridGroupingDecisions`).
  const {
    unmaskedGroupingFields,
    draftOnlyGroupingFields,
    groupingRefusesNothing,
    groupingKeyReadable,
    serverGroupedFetch,
    groupingNeedsHeaderQuery,
    groupingNeedsWholeRows,
    fetchWindow,
    groupRowQuery,
    setGroupRowQuery,
  } = useObjectGridGroupingDecisions({
    schema,
    objectName,
    objectFields,
    objectTypesPending,
    perms,
    dataSource,
    hasInlineData,
    dataConfig,
    externalManualPagination,
    hostRowCount,
    serverPageSize,
  });

  // The row load: the invalidation nonce, the load effect, and the
  // `findParams` and page-1 resets, in hook order (`./objectGridRowLoad`).
  // objectstack#35685 — the writes this grid draws itself: the hosting list's
  // registry when it has one (so the list does not re-read for them either),
  // else the grid's own.
  const hostOwnWrites = useOwnWrites();
  const localOwnWrites = React.useMemo(createOwnWrites, []);
  const ownWrites = hostOwnWrites ?? localOwnWrites;
  // The columns that show a field of the related record: their header, their
  // cell and the reader's right to them (`./relatedColumns`).
  const { relatedColumn, targets: relatedTargets, lookups: shownRelatedLookups } = useRelatedColumns({
    dataSource, objectName, fields: objectFields, columns: normalizeColumns(schemaColumns) ?? schemaFields,
  });
  React.useLayoutEffect(() => { relatedColumnRef.current = relatedColumn; }, [relatedColumn]);

  const { invalidationNonce } = useObjectGridRowLoad({
    schema, dataSource, objectName, dataConfig, hasInlineData, perms, refreshKey,
    hostReloadKey: hostedFetch?.reloadKey, hostFindParams, lastFindParamsRef, setData, setLoading, setError, setObjectSchema, setTotalMatching,
    setSelectAllMatching, schemaFields, schemaColumns, carriesConcurrencyToken, rowColorField,
    groupingProjectionKey, predicateProjectionKey, schemaFilter, schemaFilterRefusal, schemaSort,
    schemaPagination, schemaPageSize, serverPage, setServerPage, headerSort, querySearchTerm,
    searchFieldsKey, serverGroupedFetch, groupingNeedsHeaderQuery, fetchWindow, setGroupRowQuery,
    // Only a grid that draws its own writes skips them. A grid without cell
    // selection re-reads on every write, the host list's included: a related
    // list in that list's record drawer shows the outer grid's write too.
    ownWrites: hostCellSelection ? ownWrites : null,
    relatedTargets,
  });

  // objectstack#40991 — the withheld names this grid's own read leaves out (its
  // filter's comparisons, its declared sort entries while no header click
  // replaces them), drawn as the list view's notice line above the rows. A
  // grid whose rows come from a host (`data`, a bound or inline value) draws
  // none: the host prunes its own request and says so itself.
  const withheldLeftOut = React.useMemo(
    () => (!hasInlineData && !!objectName
      ? withheldNamesLeftOut(readWithheldFieldNames(objectSchema), {
          filter: schemaFilter,
          sort: headerSort && headerSort.length > 0 ? undefined : schemaSort,
          // objectstack#41020 — and the `searchableFields` its search leaves
          // out, as the list view names them (always, term or not).
          refs: Array.isArray(schema.searchableFields) ? schema.searchableFields : undefined,
        })
      : NO_WITHHELD_NAMES_LEFT_OUT),
    [hasInlineData, objectName, objectSchema, schemaFilter, schemaSort, headerSort, schema.searchableFields],
  );

  // --- NavigationConfig support ---
  // Must be called before any early returns to satisfy React hooks rules
  const navigation = useNavigationOverlay({
    navigation: schema.navigation,
    objectName: schema.objectName,
    // NON-AUTHOR SURFACE — `onNavigate` is deliberately absent from
    // `GRID_QUERY_INPUTS` (`index.tsx`), by the maintainer ruling of
    // 2026-08-19 on objectui#5234, so this read is deliberate, not missed.
    //
    // Unlike the four keys objectui#5091 ruled, this one IS declared — in
    // `@object-ui/types`' `ObjectGridSchema` (`objectql.ts`), with its own doc
    // comment — which is why the read below is plain and not a cast. It is NOT
    // drift absorbed by `BaseSchema`'s index signature: the reading that said
    // so was measured wrong and withdrawn on the card before it was ruled.
    //
    // It stays unpublished because it is a FUNCTION VALUE and a schema is a
    // SERIALISABLE DOCUMENT. `(recordId, action) => void` cannot survive a
    // metadata round-trip whatever declares it, so no author writing JSON or
    // YAML — and no AI emitting a schema document — can ever express this key.
    // Publishing it into the designer panel and the generated
    // `sdui-intrinsics.d.ts` would advertise an offer nobody can take, which
    // is the option the ruling rejected as the most AI-error-prone of the
    // three. Programmatic callers already have the channel its eight siblings
    // use: `onRowClick`, `onRowSelect`, `onCellChange`, `onRowSave`,
    // `onEdit`, `onDelete`, `onBulkDelete` and `onAddRecord` are props on
    // `ObjectGridComponentProps`, and since objectui#9547 this one is the
    // ninth prop there, which is where a caller should prefer to pass
    // it. When both are supplied the PROP WINS (maintainer ruling C on
    // objectui#9547), so `schema.onNavigate` below is the fallback read — kept,
    // because a host that builds the node in TypeScript still reaches the slot
    // that way. `__tests__/onNavigateProp-9547.test.tsx` pins both halves.
    //
    // The contract says the same thing independently: `ComponentPropsMap
    // ['object-grid']` (`@objectstack/spec@17`) is a `strictObject` and
    // rejects `onNavigate` BY NAME (`unrecognized_keys`), so an author who
    // took the offer could not save the document. Both halves — unlisted here,
    // rejected there — are pinned by `__tests__/gridNonAuthorKeys.test.tsx`,
    // together with the read itself, so this exemption cannot decay into a
    // silent drop.
    onNavigate: onNavigate ?? schema.onNavigate,
    onRowClick,
  });

  // --- Action support for action columns ---
  const { execute: executeAction, updateContext: updateActionContext, runner: actionRunner } = useAction();

  // Publish the checkbox selection into the shared ActionRunner context so
  // actions rendered OUTSIDE the grid but inside the same <ActionProvider>
  // (e.g. `list` flow buttons in the ObjectView header) can resolve a
  // recordId from the selected rows. Cleared on unmount / selection change so
  // a stale selection never leaks into later invocations.
  React.useEffect(() => {
    updateActionContext({ selectedRecords: selectedRows });
    return () => { updateActionContext({ selectedRecords: [] }); };
  }, [selectedRows, updateActionContext]);

  // Determine selection mode (support both new and legacy formats)
  // Auto-enable 'multiple' selection when bulk actions are defined OR when
  // a bulk-delete affordance is implicitly available (canDelete + onBulkDelete
  // wired by the consumer). This gives every list a multi-select + delete UX
  // out of the box without forcing each view JSON to declare bulkActions.
  // [objectstack#3720] Bulk delete is the most destructive affordance on the list, so it
  // rides the same object-level `delete` verdict as the row kebab (bucket lock
  // ∧ userActions ∧ the server's effective operation set). An author-declared
  // `bulkActions: ['delete']` / `bulkActionDefs[].operation === 'delete'` is a
  // WIRING declaration, not a permission grant — so the built-in delete is
  // filtered out of both when the verdict is off. Custom action ids and
  // `custom` operations are untouched: they route through the action runner
  // and carry their own gates. (An `update` operation is the edit verdict's —
  // see `bulkActionDefs` below.)
  const declaredBulkActions = schema.batchActions ?? schema.bulkActions;
  const explicitBulkActions = objectCanDelete
    ? declaredBulkActions
    : declaredBulkActions?.filter((a: unknown) => String(a).toLowerCase() !== 'delete');
  // [objectstack#36496] The object's actions placed at `selection` are the
  // bar's own, on every grid of the object, in the order its
  // `actionLayout.selection` gives (`selectionBarActions`). Keyed on the arm's
  // content and the served actions, so an unchanged object hands the bar the
  // same list.
  const selectionArmKey = JSON.stringify((objectSchema as any)?.actionLayout?.selection ?? null);
  const selectionBarOrder = React.useMemo(
    () => selectionBarActions((objectSchema as any)?.actions, JSON.parse(selectionArmKey)),
    [(objectSchema as any)?.actions, selectionArmKey],
  );
  // A block's `bulkActions` carries a bare action NAME, which the runner cannot execute
  // on its own — resolve each against `objectDef.actions` so it dispatches as a
  // real def. See `resolveBulkActions` (objectui#3002). A name the object does
  // not declare gets no button (spec: a bare name "names an action the object
  // declares") and is reported below, in development. The
  // canonical `'delete'` is held back: it routes to `onBulkDelete` (which owns
  // confirm + refresh), not the runner, even if the object declares an action
  // that happens to be named `delete`.
  const legacyBulkNames = (explicitBulkActions ?? []).filter(
    (a: unknown) => String(a).toLowerCase() !== 'delete',
  );
  const { defs: resolvedBulkDefs, undeclared: undeclaredBulkActions } = resolveBulkActions({
    selectionActions: selectionBarOrder.actions,
    bulkActions: legacyBulkNames,
    bulkActionDefs: Array.isArray(schema.bulkActionDefs) ? schema.bulkActionDefs : [],
    objectActions: (objectSchema as any)?.actions,
    localizeLabel: (actionName, fallback) =>
      resolveActionLabel(schema.objectName, actionName, fallback),
  });
  // [objectui#12082] …and a bulk FIELD UPDATE (`operation: 'update'`) is the
  // same object's edit verdict, the map's `rowEdit` row the row kebab's Edit
  // reads (`rowEditVerdict` above): a def that writes a patch to every selected
  // record must not outlive the caller's update grant, the effective operation
  // set or the object's policy any more than the bulk delete outlives its
  // delete verdict. A withheld def takes its dialog with it, and so the
  // executor's per-row update, its undo and its retry, which re-run that write.
  // `custom` defs are untouched, as above.
  const bulkActionDefs: BulkActionDef[] = resolvedBulkDefs.filter(
    (def: BulkActionDef) =>
      (objectCanDelete || def?.operation !== 'delete')
      && (rowEditVerdict.allowed || def?.operation !== 'update'),
  );
  // The one name still dispatched by string: `'delete'` when the author asked
  // for it — or the implicit bulk-delete affordance. An undeclared name is not
  // among them: it draws nothing.
  const keptDeleteAction = (explicitBulkActions ?? []).filter(
    (a: unknown) => String(a).toLowerCase() === 'delete',
  );
  const changeOwnerDrawn = !!onBulkChangeOwner && bulkChangeOwnerOffered !== false;
  const moveCompanyDrawn = !!onBulkMoveCompany && bulkMoveCompanyOffered !== false;
  // [objectstack#36496] The implicit Delete answers to what THIS grid
  // declares (a block's own list, its authored defs), never to the object's
  // selection actions: those are drawn on every grid of the object, and the
  // built-in Delete keeps its place beside them wherever the object allows a
  // delete, as the record arm keeps New, Edit and Delete in theirs (maintainer
  // ruling 7268555255: accepted and declared). The authored defs are counted
  // AFTER the same verdict filter `bulkActionDefs` applies above, as before
  // the move: a def the user cannot run (a field update without the edit
  // verdict) is not drawn, so it does not switch the built-in Delete off.
  const authoredBulkDefCount = (Array.isArray(schema.bulkActionDefs) ? schema.bulkActionDefs : []).filter(
    (def: BulkActionDef) =>
      (objectCanDelete || def?.operation !== 'delete')
      && (rowEditVerdict.allowed || def?.operation !== 'update'),
  ).length;
  const effectiveBulkActions: string[] = [
    ...(explicitBulkActions && explicitBulkActions.length > 0
      ? keptDeleteAction
      : canDelete && onBulkDelete && authoredBulkDefCount === 0
        ? ['delete']
        : []),
    // objectstack#35403 — the built-in bulk Change Owner, offered wherever its
    // host wires it and has not held it back (the host judges the object and
    // the grant).
    ...(changeOwnerDrawn ? [CHANGE_OWNER_BULK_ACTION] : []),
    // objectstack#44086 — and Move to Another Company, by the same rule.
    ...(moveCompanyDrawn ? [MOVE_COMPANY_BULK_ACTION] : []),
  ];
  const hasBulkActions = effectiveBulkActions.length > 0 || bulkActionDefs.length > 0;
  /**
   * [objectui#4420] The built-in Delete, as a def — so the ONE selection whose
   * records the predicate split can be reported on the surface built to report
   * it. Constructed when the dialog route is taken (`dispatchBulkAction`), and
   * drawn in the bar only to say why Delete is off (`drawnBulkDefs` below):
   * otherwise the bar's Delete stays the legacy string button it has always
   * been, because the ruling is explicit that the predicate must not change
   * whether the button is offered.
   */
  const builtInDeleteDef = (count: number): BulkActionDef => ({
    name: 'delete',
    // The word on the bar's button and on the button that runs it.
    label: t('grid.delete', { defaultValue: 'Delete' }),
    confirmLabel: t('grid.delete', { defaultValue: 'Delete' }),
    confirmText: t('grid.bulk.confirmDelete', { count, defaultValue: `${count} record(s) will be deleted.` }),
    operation: 'delete',
    variant: 'danger',
  });
  // ADR-0148 D2 — "select all N matching" names a filter, not records, and the
  // caller's own among them cannot be told from here, so a Delete that covers
  // the caller's own rows alone does not run over it. It stays in the bar,
  // off, with the reason: a button that vanishes explains nothing.
  const deletesOwnRowsByGrant = ownDelete?.through === 'data';
  const deleteIsOff = deletesOwnRowsByGrant && selectAllMatching;
  const switchedOffDelete = (def: BulkActionDef): BulkActionDef => ({
    ...def,
    actionDef: {
      ...def.actionDef,
      disabled: true,
      disabledReason: t('grid.bulk.deleteNotOverAll', { defaultValue: "Can't delete with all records selected: some may not be owned by you." }),
    },
  });
  const drawnBulkActions = deleteIsOff ? effectiveBulkActions.filter((action) => action !== 'delete') : effectiveBulkActions;
  const drawnBulkDefs = deleteIsOff
    ? [
        ...bulkActionDefs.map((def) => (def.operation === 'delete' ? switchedOffDelete(def) : def)),
        ...(effectiveBulkActions.includes('delete') ? [switchedOffDelete(builtInDeleteDef(0))] : []),
      ]
    : bulkActionDefs;
  // The names the two folds above did not draw, said once in development, and
  // only once there is nothing left to wait for. Keyed on the RESOLVED
  // `objectName` (a grid may name its object only through
  // `data: { provider: 'object', object }`), and mirroring `objectTypesPending`:
  // a schema is awaited only when there is an object to ask about and a data
  // source that can answer `getObjectSchema`, and a read that failed (inline:
  // `objectSchemaReadFailed`; the row load: `error`) is not awaited either.
  // Reported with no schema in hand, the names are said to be unread, never
  // undeclared.
  const objectSchemaAwaited =
    !!objectName && typeof dataSource?.getObjectSchema === 'function' && objectSchema == null
    && !objectSchemaReadFailed && error == null;
  const undeclaredNamesBasis = objectName && objectSchema == null ? 'unread' : 'declared';
  const undeclaredNamesAddress = {
    blockType: (schema as { type?: unknown }).type,
    objectName,
    label: schema.label ?? (schema as { title?: unknown }).title,
  };
  useUndeclaredActionNamesWarning({
    key: 'bulkActions', names: undeclaredBulkActions, ready: !objectSchemaAwaited,
    basis: undeclaredNamesBasis, address: undeclaredNamesAddress,
  });
  useUndeclaredActionNamesWarning({
    key: 'rowActions', names: undeclaredRowActions, ready: !objectSchemaAwaited,
    basis: undeclaredNamesBasis, address: undeclaredNamesAddress,
  });
  // The host predicate scope (row-action visibility, conditional formatting
  // below) and objectui#12708's capability gate, the one `RowActionMenu`
  // applies per row: read here, above the early returns where no hook may
  // sit, so the selection mode below and the Actions column's verdict see the
  // same declared set.
  const predicateScope = usePredicateScope();
  const mayInvokeRowAction = useCapabilityGate();
  // Whether a row offers an action (`./objectGridActionsColumn`): the same
  // plan the Actions column and the row's menus are drawn from.
  const rowActionOffer = resolveObjectGridRowActionOffer({
    schema, data, objectSchema, operations, resolvedRowActionDefs, wantEditAction, wantDeleteAction,
    mayInvokeRowAction, rowOperations, canEdit, canDelete, recordVerdict, approvalLocks, predicateScope,
    onEdit, onDelete, editPredicates, deletePredicates, foldInlineRowActions: inlineActionFold.folded,
  });
  let selectionMode: 'none' | 'single' | 'multiple' | boolean = false;
  if (schema.selection !== undefined) {
    // "presence enables; an explicit off wins" — the ONE rule both
    // object-armed keys on this block obey (objectui#9837, ruling A-prime, batch
    // #162 item 2), `paginationEnabled` below being the other half.
    //
    // Writing the object is how an author asks for selection; `type: 'none'`
    // is this key's own explicit off and beats the presence. Before the ruling
    // the read was `schema.selection?.type`, so an object with no `type` fell
    // through to the legacy arms and the object itself meant NOTHING — the
    // exact opposite of what the neighbouring `pagination` key taught, with no
    // error and no diagnostic either way.
    const authoredType = schema.selection?.type;
    selectionMode =
      authoredType === 'none' ? false : (authoredType ?? DEFAULT_SELECTION_TYPE);
  } else if (schema.selectable !== undefined) {
    // Legacy support — read only when `selection` is absent.
    selectionMode = schema.selectable;
  } else if (hasBulkActions || onBulkChangeOwner || onBulkMoveCompany) {
    // Auto-enable multi-select when bulk actions exist — and where the host
    // wires the bulk Change Owner whose grant it reads only once a selection
    // is open (objectstack#35403): without the selection it never gets asked.
    selectionMode = 'multiple';
  } else if (listPageGrid && rowActionOffer.anyRowOffersDeclaredAction()) {
    // objectstack#39435 — a list page's rows draw no actions of their own
    // (objectstack#35554); one selected row lifts them into the selection bar.
    // So where no author asked for selection and no bulk action opened one,
    // rows that offer a declared row action are selectable one at a time —
    // otherwise the row's context menu would be the only way to reach it. The
    // built-in Edit / Delete alone open nothing: the opened record offers them.
    selectionMode = 'single';
  }
  // objectstack#39435 — the author switched selection off (`selection.type:
  // 'none'`, legacy `selectable: false`): no selection can lift a row's
  // actions, so a list page's rows keep their own row controls.
  const selectionAuthoredOff =
    !selectionMode && (schema.selection !== undefined || schema.selectable !== undefined);
  // `selection.type: 'single'` caps the selection at one row (the data-table
  // enforces replace-on-select, #2941), so the cross-page "select all N
  // matching" escalation must never be offered.
  const singleSelection = selectionMode === 'single';

  // Publish whether these rows can be selected at all beside the selection
  // itself, so a control outside the grid that needs a selected row can tell
  // "nothing selected yet" from "nothing selectable here" (objectstack#27831:
  // the list header leaves out a single-record action no selection can ever
  // lift). Declared ahead of the early returns below, so it is published
  // while the grid is still loading as well.
  const rowsSelectable = !!selectionMode;
  React.useEffect(() => {
    updateActionContext({ selectionAvailable: rowsSelectable });
    return () => { updateActionContext({ selectionAvailable: undefined }); };
  }, [rowsSelectable, updateActionContext]);

  // objectstack#35883 — the page's 「Select」 (`requestListSelection`) opens a
  // card selection with nothing ticked yet. Only a request made after this
  // grid mounted counts.
  // The page draws 「Select」 only where it would open one: on cards whose rows
  // take more than one tick.
  const cardsSelectRequestable = useCardView && rowsSelectable && !singleSelection;
  usePublishListSelectable(gridRoot, cardsSelectRequestable);
  const selectionRequest = useListSelectionRequest(gridRoot);
  const seenSelectionRequest = React.useRef(selectionRequest);
  useEffect(() => {
    if (selectionRequest === seenSelectionRequest.current) return;
    seenSelectionRequest.current = selectionRequest;
    if (cardsSelectRequestable) setCardSelecting(true);
  }, [selectionRequest, cardsSelectRequestable]);
  // A long press on a card: held 500 ms without moving starts the selection
  // with that card ticked; the click that follows the press is swallowed.
  const longPress = React.useRef<{ timer: ReturnType<typeof setTimeout> | null; x: number; y: number; fired: boolean }>({
    timer: null, x: 0, y: 0, fired: false,
  });
  useEffect(() => () => {
    if (longPress.current.timer) clearTimeout(longPress.current.timer);
  }, []);

  // --- Row color support ---
  const getRowClassName = useRowColor(schema.rowColor);
  // The row's tint, on its table row and on its phone card alike: a host's
  // `rowTint` wins over the authored `rowColor`.
  const rowTintClassOf = (row: any): string | undefined => rowTintClass(rowTint?.(row)) ?? getRowClassName(row);

  // --- Conditional formatting support ---
  // Delegates to the shared CEL evaluator (issue #1584 / ADR-0058) so the grid
  // and ListView reach the identical verdict and the whole platform speaks one
  // expression dialect. The host predicate scope is bound so `features.*`
  // predicates resolve, mirroring row-action visibility.
  // (`predicateScope` is read above, beside the selection mode.)
  const getRowStyle = useCallback((row: Record<string, unknown>): React.CSSProperties | undefined => {
    const rules = schema.conditionalFormatting;
    if (!rules || rules.length === 0) return undefined;
    // `objectSchema.fields` binds relation fields as the stored foreign key
    // rather than the record `$expand` substituted for them — the grid expands
    // every relational COLUMN, so without this a rule comparing one could only
    // ever be false (see `toPredicateRecord`).
    const style = resolveConditionalFormatting(row, rules as any, predicateScope, objectSchema?.fields);
    return Object.keys(style).length > 0 ? (style as React.CSSProperties) : undefined;
  }, [schema.conditionalFormatting, predicateScope, objectSchema]);

  // The grouping: the group value formatter and date faces, the server group
  // headers and rows, and the grouped data, in hook order (`./objectGridGrouping`).
  // objectstack#35689 — the rows the figures read: each saved row in place of
  // the row read (the footer), and, for the groups, a row still held in its
  // group (`heldInGroup`) as it was read.
  const savedData = useMemo(() => rowsAsSaved(data, rowPatches), [data, rowPatches]);
  const groupedData = useMemo(() => rowsAsSaved(data, rowPatches, heldInGroup), [data, rowPatches, heldInGroup]);
  const {
    temporalGroupFaces, groupWhere, groupHeaders, groups, isGrouped, toggleGroup, groupRows, groupRowsSettling,
  } = useObjectGridGrouping({
    schema, dataSource, objectName, objectFields, objectTypesPending, data: groupedData, setData,
    setTotalMatching, t, translateOptions, groupedPage, setGroupedPage, groupedPageSize, refreshKey,
    serverPageSize, groupRowQuery, groupingKeyReadable, groupingRefusesNothing,
    unmaskedGroupingFields, serverGroupedFetch, invalidationNonce, hostReloadKey: hostedFetch?.reloadKey,
    savedFigureNonce, regroupNonce,
  });
  // objectstack#35685 — the rows the grid read, as an undo finds its record
  // among them when it runs: the page's rows, and a server-grouped group's.
  const loadedRowsRef = React.useRef<{ data: any[]; pages: Record<string, { rows?: any[] } | undefined> }>({ data, pages: {} });
  useEffect(() => {
    loadedRowsRef.current = { data, pages: (groupRows.pages ?? {}) as Record<string, { rows?: any[] } | undefined> };
  });

  // The fan-out query, the resolved match total and the column summaries, in
  // hook order (`./objectGridSummaries`).
  // objectstack#35702 — the reader's footer picks, each held until the view
  // the host hands back declares it.
  const [summaryPicks, setSummaryPicks] = useState<Readonly<Record<string, ColumnSummaryType | null>>>({});
  // objectstack#39270 — the host's `rowCount` is only the rows it has loaded
  // so far: it loads window by window, says there is more, and handed no
  // larger count (a list that declined the total). That number is a window
  // size, never the set's count, so nothing here prints it as one.
  const hostCountIsWindow = externalManualPagination && !!onLoadMore && !!hasMoreRows
    && typeof hostRowCount === 'number' && hostRowCount <= savedData.length;
  const {
    bulkFanoutParams, resolvedTotalMatching, summaries, hasSummary, summaryTypes,
  } = useObjectGridSummaries({
    schema, dataSource, objectName, objectFields, objectTypesPending, data: savedData, hasInlineData,
    externalManualPagination, hostCountIsWindow, hostFindParams, hostRowCount, lastFindParamsRef, totalMatching, refreshKey, serverPage,
    fetchWindow, serverGroupedFetch, isGrouped, summaryPicks,
  });
  const declaredSummaryKey = declaredColumnSummaryKey(schema.columns);
  useEffect(() => {
    setSummaryPicks((picks) => {
      const declared = new Map(declaredSummaryKey.split('|').filter(Boolean).map((e) => e.split('=') as [string, string]));
      const kept = Object.entries(picks).filter(([field, pick]) => (declared.get(field) ?? null) !== pick);
      return kept.length === Object.keys(picks).length ? picks : Object.fromEntries(kept);
    });
    // Keyed on the declared calculations' content, never the columns' identity.
  }, [declaredSummaryKey]);
  const pickColumnSummary = useCallback((field: string, summary: ColumnSummaryType | null) => {
    setSummaryPicks((picks) => ({ ...picks, [field]: summary }));
    // A pick the host did not save is taken back, unless a later pick on the
    // same column has replaced it meanwhile.
    const withdraw = () => setSummaryPicks((picks) => {
      if (!(field in picks) || picks[field] !== summary) return picks;
      const { [field]: _withdrawn, ...rest } = picks;
      return rest;
    });
    const saved = onColumnSummaryPick?.(field, summary);
    if (saved === false) withdraw();
    else if (saved && typeof (saved as Promise<void | boolean>).then === 'function') {
      (saved as Promise<void | boolean>).then((ok) => { if (ok === false) withdraw(); }, withdraw);
    }
  }, [onColumnSummaryPick]);
  const summaryPickKey = summaryPickFields ? summaryPickFields.join('\n') : undefined;
  const pickableSummaryFields = useMemo(
    () => (summaryPickKey === undefined ? undefined : new Set(summaryPickKey.split('\n').filter(Boolean))),
    [summaryPickKey],
  );
  const { t: summaryT } = useSummaryTranslation();
  // A host's resident row is drawn with no calculation too, and under a
  // reader who may change the view each cell is its picker.
  const residentRowDrawn = !!residentSummaryRow && !onColumnSummaryChange && !isGrouped && !useCardView;
  useEffect(() => {
    onResidentSummaryRowChange?.(residentRowDrawn);
  }, [onResidentSummaryRowChange, residentRowDrawn]);

  // objectstack#35883 — tell the page whether a selection is open (it hides
  // its floating create button, which would sit on the selection bar).
  usePublishListSelecting(gridRoot, selectedRows.length > 0 || cardSelecting);

  // objectstack#35554 — a host that loads its rows window by window
  // (`onLoadMore`) is asked for the next window as the table's scroll box
  // nears its end, and the box's position is kept across a return to the list
  // (`./objectGridInfiniteLoad`). On a phone the box is the record cards'
  // scroller (objectstack#36407).
  useInfiniteRowLoad({
    root: gridRoot,
    enabled: !!onLoadMore,
    hasMore: !!hasMoreRows,
    loading,
    rowCount: data.length,
    onLoadMore,
    restoreKey: scrollRestoreKey,
  });

  // The authored-input diagnostics (`columns`, `bulkActionDefs`, page size),
  // three `console.warn` effects, run here in hook order (`./objectGridDiagnostics`).
  useObjectGridDiagnostics(schema);

  // `generateColumns`, the column generator, in hook order (`./objectGridGenerateColumns`).
  const { generateColumns, synthesizeFieldColumn } = useObjectGridGenerateColumns({
    schema, dataSource, data, dataConfig, hasInlineData, objectName, objectSchema, objectFields,
    objectTypesPending, schemaFields, schemaColumns, perms, navigation, executeAction, predicateScope,
    resolveFieldLabel, translateOptions, uiLanguage, recordLinkAdornment, rowOpensRecord, rowRecordLink, relatedColumn,
  });

  // Formats this grid can actually deliver (objectui#2942): the server stream
  // handles csv/xlsx/json, the client fallback only csv/json. Declared-but-dead
  // formats used to render as menu items whose click did nothing; now they're
  // dropped from the menu (with a one-time warning for the app author).
  //
  // The filter is format-AGNOSTIC — it keeps what `supported` lists — so it
  // still covers the live case (`xlsx` declared with no server stream) and, for
  // free, the legacy one: `'pdf'` was declined platform-side
  // (objectstack#1301) and left the spec's format enum in 17.0.0
  // (objectstack#8010), so it is no longer authorable, but metadata stored
  // before the retirement still carries it until `os migrate meta --from 16`
  // runs. Such a value reaches here and is dropped by the same rule, with no
  // `'pdf'`-specific branch to keep alive (objectui#4535).
  // (Hoisted above the error/loading early returns to satisfy hooks rules.)
  //
  // [objectstack#39475] The block every export read below takes: the declared
  // one, or — on a grid over an object that declares none — the default block
  // (`UNDECLARED_EXPORT_OPTIONS`). A grid that names no object stays
  // explicit-only. Platform hosts that must not offer export write
  // `exportOptions: { formats: [] }` on the node they build.
  // Bound WITHOUT a type annotation and read directly (no second alias):
  // `ObjectGrid.exportOptionsKeys.test.ts` follows `const NAME =
  // schema.exportOptions` as an alias of the block, one level deep.
  const exportOptions = schema.exportOptions ?? (objectName ? UNDECLARED_EXPORT_OPTIONS : undefined);
  const exportableFormats = useMemo(() => {
    const declared = exportOptions?.formats || ['csv', 'json'];
    const serverAvailable = typeof dataSource?.exportDownload === 'function'
      && !!objectName
      && !hasInlineData
      && exportOptions?.streaming !== false;
    const supported = serverAvailable ? ['csv', 'xlsx', 'json'] : ['csv', 'json'];
    return declared.filter((f: string) => supported.includes(f));
  }, [exportOptions, dataSource, objectName, hasInlineData]);
  useEffect(() => {
    const declared = exportOptions?.formats;
    if (!declared) return;
    const dropped = declared.filter((f) => !exportableFormats.includes(f));
    if (dropped.length > 0) {
      console.warn(`[ObjectUI] ObjectGrid export: unsupported format(s) hidden from the menu: ${dropped.join(', ')}`);
    }
  }, [exportOptions, exportableFormats]);

  const handleExport = useCallback((format: ListViewExportFormat) => {
    // Object-level export permission gate. Default-allow: an explicit
    // `operations.export === false` blocks it, and so does a closed object export
    // verdict (`objectExportOffered`: the object's `userActions.exportCsv`, and
    // the server's effective API operation set excluding `export` when one is
    // handed down, objectstack#3391). A missing effective set leaves the
    // object's own verdict alone.
    if (schema.operations?.export === false) return;
    if (!objectExportOffered) return;
    const maxRecords = exportOptions?.maxRecords || 0;
    const includeHeaders = exportOptions?.includeHeaders !== false;
    // Download filename: `<配置前缀|对象中文标签|API名>-<视图名>-<日期时间>.<ext>`,
    // e.g. `合同-进行中-20260714-153045.xlsx`. The translated object label (when
    // the schema has loaded) beats the raw API name; a configured
    // exportOptions.fileNamePrefix beats both (and suppresses the view label).
    const fileNameFor = (ext: string) => buildExportFileName(ext, {
      prefix: exportOptions?.fileNamePrefix,
      label: objectSchema?.label,
      objectName: objectName || schema.objectName,
      // `title` is the deprecated spelling of `label` and takes the same door:
      // the spec types it `I18nLabel`, so an inline locale map reaches this
      // string sink and must resolve here, not stringify (objectui#10993).
      viewLabel: resolveInlineI18nLabel(schema.label, displayLocale)
        || resolveInlineI18nLabel(schema.title, displayLocale),
    });

    // objectstack#45725 — said once the file is there, on a toast as the
    // columns left out are: the menu that ran the export has closed by now.
    // `known` is the total that came with the rows of the file.
    const sayFewerRecords = async (held: number, query: Record<string, unknown>, known?: number | null) => {
      const count = async () => (known != null ? { total: known } : dataSource!.find(objectName!, { ...query, $top: 0 }));
      const text = await exportedFewerText(held, count, t, displayLocale);
      if (text) toast.warning(text, { duration: EXPORT_NOTICE_MS });
    };

    // Server-streamed path: csv / xlsx / json via dataSource.exportDownload.
    // XLSX is server-only; type-aware value formatting, field resolution and
    // permission enforcement all happen server-side. Mirrors the grid's
    // configured filter + sort so the exported file matches what's shown.
    const serverEligible = (format === 'csv' || format === 'xlsx' || format === 'json')
      && typeof dataSource?.exportDownload === 'function'
      && !!objectName
      && !hasInlineData
      // Honor an opt-out: schema.exportOptions.streaming === false forces client-side.
      && exportOptions?.streaming !== false;

    if (serverEligible) {
      const cols = generateColumns().filter((c) => c.accessorKey !== '_actions');
      const { fields, leftOut } = columnExportFields(cols.map((c) => c.accessorKey), objectSchema?.fields, relatedColumn, perms);
      const labelsOf = (names: readonly string[]) => names
        .map((name) => cols.find((c) => c.accessorKey === name)?.header || name)
        .join(t('validation.formInvalidJoiner'));
      const nothingToExport = fields.length === 0 && columnsLeftOutText(leftOut, false, t, labelsOf);
      if (nothingToExport) {
        setExportError(nothingToExport);
        return;
      }

      // Same lowered value the fetch above sends, which is what keeps the
      // downloaded file agreeing with the screen: both read `schemaFilter`
      // AFTER `toFilterNode`, so an authored `ViewFilterRule[]` cannot reach
      // the wire as bare rule objects on one path and as AST on the other.
      //
      // objectstack#34989 — less what names a field a disabled package
      // withholds, as the fetch leaves it out (`objectGridRowLoad`): the door
      // refuses the name, and with it the download.
      const withheld = readWithheldFieldNames(objectSchema);
      const servedFilter = withoutWithheldFilterFields(schemaFilter, withheld);
      const filter = Array.isArray(servedFilter) ? servedFilter : undefined;
      // objectstack#45725 — the sort of a header click and the term in the
      // search box, as the rows on screen were asked for: a file taken during
      // a search held every record, in the order of the view.
      const servedSort = headerSort && headerSort.length > 0 ? headerSort : withoutWithheldSort(schemaSort, withheld);
      const sort = Array.isArray(servedSort)
        ? servedSort
            .filter((s: any) => s && s.field)
            .map((s: any) => ({ field: s.field, direction: (s.order as 'asc' | 'desc') ?? 'asc' }))
        : undefined;
      const search = querySearchTerm.trim();
      const searchFields = schema.searchableFields?.filter((name) => !refersToWithheldField(name, withheld));
      const searchesFields = search !== '' && !!searchFields && searchFields.length > 0;

      setExportError(null);
      setExportBusy(true);
      void (async () => {
        try {
          const blob = await dataSource!.exportDownload!(objectName!, {
            format: format as 'csv' | 'xlsx' | 'json',
            fields: fields.length ? fields : undefined,
            filter,
            ...(search ? { search } : {}),
            ...(searchesFields ? { searchFields } : {}),
            sort,
            includeHeaders,
            limit: maxRecords > 0 ? maxRecords : undefined,
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = fileNameFor(format);
          a.rel = 'noopener';
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          setShowExport(false);
          // On a toast: the menu that ran the export has closed by now.
          const notice = columnsLeftOutText(leftOut, true, t, labelsOf);
          if (notice) toast.warning(notice, { duration: EXPORT_NOTICE_MS });
          void sayFewerRecords(exportRowLimit(maxRecords), {
            ...(filter ? { $filter: filter } : {}),
            ...(search ? { $search: search } : {}),
            ...(searchesFields ? { $searchFields: searchFields } : {}),
          });
        } catch (err) {
          // Surface the failure instead of swallowing it (e.g. permission denied
          // or a server error) — the toolbar shows the message.
          console.error('ObjectGrid export failed:', err);
          // A refusal says the Console's sentence, never the server's text, and
          // names the related column it is about when there is one.
          const refused = relatedColumnRefused(err);
          setExportError(refused ? columnsLeftOutText(refused, false, t, labelsOf)
            : isPermissionError(err) ? t('view.exportNotPermitted')
              : exportTooLarge(err) ? t('view.exportTooLarge')
              : err instanceof Error ? err.message : String(err));
        } finally {
          setExportBusy(false);
        }
      })();
      return;
    }

    // Client-side fallback (legacy synchronous blob path).
    const exportData = maxRecords > 0 ? data.slice(0, maxRecords) : data;

    const downloadFile = (blob: Blob, filename: string) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    };

    const escapeCsvValue = (val: any): string => {
      const str = val == null ? '' : String(val);
      return str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')
        ? `"${str.replace(/"/g, '""')}"`
        : str;
    };

    // objectui#10583 — a MASKED field leaves neither file. The same rule that
    // stamps `TableColumn.masked` (`isMaskedGridColumn`, the narrow-only union
    // of the column's type and the object-declared type), asked per KEY
    // because the JSON branch writes whole records, including fields that are
    // not columns. While the object's field types are unknown (objectui#10657),
    // a key with no column type of its own is WITHHELD and leaves both files
    // too: a record field no column types is judged by its object type alone,
    // and there is none yet.
    const columnTypeByKey = new Map(generateColumns().map((c) => [c.accessorKey, c.type]));
    const isMaskedKey = (key: string) =>
      isMaskedGridColumn(columnTypeByKey.get(key), objectFields?.[key]?.type, objectTypesPending);

    if (format === 'csv') {
      const cols = generateColumns().filter((c) => c.accessorKey !== '_actions' && !isMaskedKey(c.accessorKey));
      const fields = cols.map((c) => c.accessorKey);
      const headers = cols.map((c) => c.header);
      const rows: string[] = [];
      if (includeHeaders) {
        rows.push(headers.join(','));
      }
      exportData.forEach(record => {
        rows.push(fields.map((f: string) => escapeCsvValue(record[f])).join(','));
      });
      downloadFile(csvBlob(rows.join('\n')), fileNameFor('csv'));
    } else if (format === 'json') {
      const unmasked = exportData.map((record) =>
        Object.fromEntries(Object.entries(record).filter(([key]) => !isMaskedKey(key))),
      );
      downloadFile(new Blob([JSON.stringify(unmasked, null, 2)], { type: 'application/json' }), fileNameFor('json'));
    }
    setShowExport(false);
    // Only the rows the grid has loaded are in this file.
    const loadedBy = lastFindParamsRef.current;
    if (dataSource && objectName && !hasInlineData && loadedBy) {
      const { $filter, $search, $searchFields } = loadedBy;
      void sayFewerRecords(exportData.length, {
        ...($filter !== undefined ? { $filter } : {}),
        ...($search !== undefined ? { $search } : {}),
        ...($searchFields !== undefined ? { $searchFields } : {}),
      }, totalMatching);
    }
  }, [data, totalMatching, exportOptions, schema.operations?.export, objectExportOffered, schema.objectName, objectName, objectSchema, objectFields, objectTypesPending, generateColumns, dataSource, hasInlineData, schemaFilter, schemaSort, headerSort, querySearchTerm, schema.searchableFields, t, displayLocale, perms, relatedColumn]);

  // objectstack#40303 — the selection holds only rows the grid holds
  // (`./objectGridSelection`): a selected record deleted through the row
  // callback or gone on a re-read leaves the selection with it. It sits above
  // the early returns below so every render calls it; `resetSelection` is a
  // function declaration so it is in scope here.
  useEffect(() => {
    if (loading || selectAllMatching) return;
    const held = pruneSelectionToRows(selectedRows, data);
    if (held === selectedRows) return;
    if (held.length === 0 && !cardSelecting) {
      resetSelection();
      onRowSelect?.([]);
      return;
    }
    setSelectedRows([...held]);
    onRowSelect?.([...held]);
  }, [data, loading]);

  // objectstack#42612 — the grid's `label` (or deprecated `title`) is drawn as
  // its title above the rows, and names the grid's region; see `objectGridTitle`.
  const gridTitleId = React.useId();
  const gridTitleText = resolveObjectGridTitle(schema, displayLocale);
  const gridTitle = <ObjectGridTitle id={gridTitleId} text={gridTitleText} />;
  const gridRegionProps = gridTitleText
    ? { role: 'region' as const, 'aria-labelledby': gridTitleId }
    : {};

  // [objectui#7189] A server-grouped grid fails like any other load: the
  // header query refused, or a view filter that would not lower for it.
  const loadError = error
    ?? (serverGroupedFetch ? (groupWhere.error ?? groupHeaders.error ?? null) : null);
  // …and it is loading until its group set has first arrived: the flat fetch
  // it skips never clears `data`'s emptiness, so `loading` alone says nothing.
  const serverGroupsFirstLoad = serverGroupedFetch && !groupHeaders.headers;
  const drawsFirstLoad = (loading && data.length === 0) || serverGroupsFirstLoad;
  useHostedLoadReport(hostedFetch, hostedLoadOf({
    error: loadError,
    firstLoad: drawsFirstLoad,
    asking: loading || groupHeaders.loading,
    drawsNothing: isGrouped ? groups.length === 0 : data.length === 0,
  }));

  // objectui#9050 step 2 — a refused filter: `schema.filter` (a render-time
  // `useMemo`, which would otherwise have thrown out of render), or a
  // `FilterOperatorError` the load effect caught. The second entry used to be
  // `schema.defaultFilters`, lowered inside the load effect; that alias is not
  // read since `@objectstack/spec` 18 retired it (objectui#12030). Ahead of the
  // load-error branch because it is not a
  // load failure: nothing was ever sent, and the repair is in the author's
  // metadata rather than in the network. It NAMES the operator, which is what
  // separates it from the `SchemaErrorBoundary`'s "Component failed to render"
  // banner — and from the "Error loading grid" heading this path used to show.
  const filterRefusal = schemaFilterRefusal
    ?? (error instanceof FilterOperatorError ? error : undefined);
  if (filterRefusal) {
    return (
      <div
        role="alert"
        className="p-3 sm:p-4 border border-amber-300 bg-amber-50 rounded-md"
        data-testid="grid-malformed-filter"
      >
        {/* Separately addressable: this is the half that has to NAME the
            operator, and the technical line below repeats the token
            incidentally. */}
        <h3 className="text-amber-800 font-medium" data-testid="grid-malformed-filter-subject">
          {t('view.malformedFilter', { subject: filterRefusalSubject(filterRefusal) ?? '' })}
        </h3>
        <p className="text-amber-700 text-sm mt-1">{filterRefusal.message}</p>
      </div>
    );
  }

  // [objectui#10881] A grouping of rows a host declared to be one page of
  // more, refused in the load-error panel's own shape with its own sentence
  // (`groupingNeedsWholeRows`). Nothing to wait for: the rows are the host's,
  // so this comes before the spinner.
  if (groupingNeedsWholeRows) {
    return (
      <div
        role="alert"
        className="p-3 sm:p-4 border border-red-300 bg-red-50 rounded-md"
        data-testid="grid-grouping-needs-whole-rows"
      >
        <h3 className="text-red-800 font-medium">{t('grid.errorLoading')}</h3>
        <p className="text-red-600 text-sm mt-1">{t('grid.grouping.needsWholeRows')}</p>
      </div>
    );
  }

  // objectstack#44673 — nor does a read that failed after a bulk run take the
  // open dialog's result away: this panel comes when the dialog closes.
  if (loadError && !activeBulkDef) {
    return (
      <div className="p-3 sm:p-4 border border-red-300 bg-red-50 rounded-md">
        <h3 className="text-red-800 font-medium">{t('grid.errorLoading')}</h3>
        <p className="text-red-600 text-sm mt-1">{loadError.message}</p>
      </div>
    );
  }

  // objectstack#44583 — a bulk run that emptied the list can be followed by
  // another read while its dialog shows the result: not a first load.
  if (drawsFirstLoad && !activeBulkDef) {
    if (useCardView) {
      return (
        <div className="space-y-2 p-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="border rounded-lg p-3 bg-card animate-pulse">
              <div className="h-5 bg-muted rounded w-3/4 mb-3" />
              <div className="flex items-center justify-between mb-2">
                <div className="h-4 bg-muted rounded w-1/4" />
                <div className="h-5 bg-muted rounded-full w-20" />
              </div>
              <div className="h-3 bg-muted rounded w-1/3" />
            </div>
          ))}
        </div>
      );
    }
    // The loading face draws inside the SAME root element the loaded table
    // draws in (the final return below: same type, same place, same ref), so
    // React keeps that element across the swap and `gridRoot` — and the list
    // page's scope answer read off it — is already known when the rows first
    // render: a list page's rows draw once, without row-end controls
    // (objectstack#37575).
    return (
      <div ref={setRootRef} className="relative h-full flex flex-col" data-object-grid-root="" {...gridRegionProps}>
        {gridTitle}
        <div className="p-4 sm:p-8 text-center">
          <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-foreground"></div>
          <p className="mt-2 text-sm text-muted-foreground">{t('grid.loading')}</p>
        </div>
      </div>
    );
  }

  // [objectui#10881] A grouping the data source cannot count, refused in the
  // load-error panel's own shape: nothing was fetched, and the sentence names
  // the member the data source would need (`groupingNeedsHeaderQuery`). AFTER
  // the spinner, deliberately: the refusal is decided before the object's
  // field types are known, and a grouping whose only key turns out to be a
  // masked type is no grouping at all — so while that one read is in flight
  // the grid shows it is loading, never an error it is about to withdraw.
  if (groupingNeedsHeaderQuery) {
    return (
      <div
        role="alert"
        className="p-3 sm:p-4 border border-red-300 bg-red-50 rounded-md"
        data-testid="grid-grouping-needs-header-query"
      >
        <h3 className="text-red-800 font-medium">{t('grid.errorLoading')}</h3>
        <p className="text-red-600 text-sm mt-1">{t('grid.grouping.needsHeaderQuery')}</p>
      </div>
    );
  }

  // objectstack#34898 — the grouping sentences' non-blocking sibling. A
  // grouping entry on a field only the draft declares is dropped
  // (`draftOnlyGroupingFields`) and the grid draws ungrouped, or grouped by the
  // published entries left. Unlike the two refusals above nothing is withheld,
  // so this is no panel replacing the grid: it is one line drawn above the
  // rows, under the description, by every branch that draws them (the card
  // view and the table), in the strip `ListView` draws its own draft-preview
  // note in, so it is read before the rows it explains.
  const groupingDraftOnlyNote = draftOnlyGroupingFields.length > 0 ? (
    <p
      role="status"
      className="px-3 sm:px-4 py-1.5 text-xs text-muted-foreground border-b bg-muted/40"
      data-testid="grid-grouping-draft-only"
    >
      {t('grid.grouping.draftOnly', {
        fields: draftOnlyGroupingFields
          .map((field) => {
            const fallback = (objectFields?.[field] as { label?: string } | undefined)?.label || field;
            return schema.objectName ? resolveFieldLabel(schema.objectName, field, fallback) : fallback;
          })
          .join(', '),
      })}
    </p>
  ) : null;

  // objectstack#37278 — the server answered only PART of the view's groups
  // (`hasMore` on a header answer: the deployment's default page size cut
  // them). The groups drawn keep their exact counts, so nothing is withheld
  // and this is no panel: one line in the draft note's strip, saying the list
  // of groups is not the whole set.
  const withheldFieldsNote = <WithheldFieldsNotice fields={withheldLeftOut} className="sm:px-4" />;

  const groupsPartialNote = serverGroupedFetch && groupHeaders.partial ? (
    <p
      role="status"
      className="px-3 sm:px-4 py-1.5 text-xs text-muted-foreground border-b bg-muted/40"
      data-testid="grid-grouping-more-groups-not-loaded"
    >
      {t('grid.grouping.moreGroupsNotLoaded')}
    </p>
  ) : null;

  // The generated columns, enriched and folded, with the persisted widths and
  // order applied (`./objectGridPersistedColumns`).
  const { persistedColumns } = resolveObjectGridPersistedColumns({
    generateColumns, objectFields, objectName, perms, objectTypesPending, columnState,
  });

  // The Actions column and the pinned column sets (`./objectGridActionsColumn`).
  const {
    rowActionMenuProps, rowOffersAction, tableOffersRowActions,
    columnsWithActions, hasActions, hasPinnedColumns, hasUserPinnedColumns, pinnedLeftCols,
    pinnedRightCols, unpinnedCols, rightPinnedClasses, rightPinnedCellClasses, userLeftPinnedCount,
    overlayActionsColumn,
  } = resolveObjectGridActionsColumn({
    schema, data, objectName, objectSchema, persistedColumns, operations, resolvedRowActionDefs,
    wantEditAction, wantDeleteAction, mayInvokeRowAction, rowOperations, canEdit, canDelete,
    recordVerdict, approvalLocks, demandRowActions, predicateScope, onEdit, onDelete, editPredicates,
    onOpen: rowRecordLink ? (row: any) => navigation.handleClick(row) : undefined,
    deletePredicates, executeAction, setRefreshKey, t, foldInlineRowActions: inlineActionFold.folded,
    drawRowControls: !listPageGrid || selectionAuthoredOff,
    rowActionsPlacement: hostRowActionsPlacement === 'overlay' || inlineActionFold.actionsOverlay ? 'overlay' : 'column',
  });

  // Density-driven cell padding/font (applied to every column so it actually reaches <td>).
  // `h-*` enforces a minimum row height so the action-button column doesn't dictate it.
  // objectstack#36048 — the default (`compact`) row is 36px, its line
  // included, as the header is (it was a 32px cell, objectstack#35548). The
  // measured heights are pinned by `e2e/list-frame-geometry-35548.spec.ts`.
  // The compact arm is `./objectGridCompactRow`, which the page `row-table`
  // block reads too (objectstack#41645).
  const rowHeightCellClass =
    rowHeightMode === 'compact'
      ? OBJECT_GRID_COMPACT_CELL_CLASS
      : rowHeightMode === 'short'
        ? 'px-3 py-1 h-9 text-sm leading-normal'
        : rowHeightMode === 'tall'
          ? 'px-3 py-2.5 h-14 text-sm'
          : rowHeightMode === 'extra_tall'
            ? 'px-3 py-3.5 h-16 text-sm leading-relaxed'
            : 'px-3 py-1.5 h-11 text-sm leading-normal';

  // Body cells get `px-3` from rowHeightCellClass; give the header the same
  // horizontal padding so header labels line up exactly with the cell content
  // below them (the primitive <th> default is px-4, which is 4px wider).
  const applyDensity = (col: any) => ({
    ...col,
    className: ['px-3', col.className].filter(Boolean).join(' '),
    cellClassName: [rowHeightCellClass, col.cellClassName].filter(Boolean).join(' '),
  });

  // Server-side pagination applies to every list whose rows the server pages:
  // the flat, server-fetched list, and a server-grouped one (per group).
  // Inline/static data paginates in-memory, and so does a grid grouping a page
  // it fetched (grouped mode keeps whole groups together via its own
  // groupedPage state), so they stay on DataTable's client-side slicing.
  //
  // Declared here rather than beside the rest of the manual-mode wiring below
  // because `orderedColumns` needs it: which columns may be sorted at all
  // depends on whether the sort is the server's.
  //
  // [objectui#7189] The grouped exclusion is gone for a grid that groups on
  // the SERVER: it pages each group's rows there (see `renderServerGroupFooter`), so its
  // sort is the server's too. A grid grouping a page it fetched from a source
  // that cannot answer the header query still holds whole groups in memory.
  const useServerPagination = !hasInlineData && (!isGrouped || serverGroupedFetch);

  // Either we own the server fetch (useServerPagination) or a parent does
  // (externalManualPagination). This is the FLAT table's pager: a grouped grid
  // pages whole groups and each group's rows (`renderServerGroupFooter`) — so it
  // never switches this on. Both server modes feed DataTable a manual pager
  // backed by the real match total.
  const manualPaginationOn = (useServerPagination || externalManualPagination) && !isGrouped;

  // Server-side sorting, in either of the two server modes (objectui#3106).
  //
  // Tied to who owns the ROWS, not to who owns the pager: whenever `data` is
  // one window of a larger collection, sorting it in the browser orders that
  // window and nothing else. A server-grouped grid holds one PAGE of each
  // group, so its sort is the server's (objectui#7189); a grid grouping rows
  // it holds keeps DataTable's own client-side sort.
  const manualSortingOn = manualPaginationOn || (isGrouped && serverGroupedFetch);

  // Server-side search, on exactly the same condition (objectui#3118). Same
  // question, filter axis: when `data` is one window, a `.filter()` over it
  // narrows the fifty rows on screen while the rest of the collection never
  // participates — and unlike a mis-scoped sort, the count it produces reads as
  // a statement about the whole list. A flat grid over inline rows holds every
  // row it displays, so its box keeps filtering client-side, where it is
  // honest. A grouped grid draws no box (each group's table is
  // `searchable: false`); one that groups on the server sends its term — typed
  // while flat, or a host's `search` — on its group header query and on every
  // group's row query (objectui#11021), so its groups are the searched ones.
  const manualSearchOn = manualPaginationOn;

  /**
   * [#5729] The SERVED per-column sortability projection for this object —
   * objectstack#10235's ruling A, consumed rather than re-derived.
   *
   * `undefined` means the metadata response carried no `sortability` key at
   * all: a backend older than the upstream change, or an inline/mock data
   * source. That is NOT "nothing is sortable" — see the branch in
   * `withSortability` below, which is why this stays a nullable projection
   * instead of collapsing to an empty map at the read.
   */
  const platformSortability = readObjectSortability(objectSchema);

  /**
   * Withhold the sort affordance from a column the server cannot honestly order
   * by, when the sort is the server's (objectui#3096 + #3106, #3950).
   *
   * THREE reasons, one mechanism — a column is offered as a sort key only when
   * none holds:
   *
   *  - RELATIONAL (`lookup` / `master_detail` / `user` / `tree`): the column
   *    stores a foreign-key id and shows the related record's name. A server
   *    `$orderby` can only order by the stored id — objectstack#4256 settled
   *    that no relation join is coming — so the column of names would come back
   *    in an order with no relation to the names.
   *  - UNMATERIALIZED (`formula`): no driver materialises a column for it, so
   *    there is nothing to order by at all. That sort never worked; until
   *    objectstack#6994 the platform did not say so (a `200` whose rows carried
   *    the values they were asked to be ordered by, unordered), and now it
   *    answers `400 INVALID_SORT`. Both are the same defect on this side of the
   *    wire: a header offering a sort the platform cannot perform.
   *
   * The ListView toolbar's sort picker withholds both for exactly these
   * reasons; a clickable header would have been the same illusion through a
   * different control.
   *
   *  - CLOSED to the reader (objectstack#46825): while a shared view is
   *    designed the list draws a column of the object's definition that the
   *    reader's own permission answer closes, and the server refuses a sort on
   *    it. `getFieldPermissions` is that answer, whatever read scope is mounted.
   *
   * Only under manual sorting. A client-side sort keys off the value the cell
   * renders (`getSortValue`, #3096) — the resolved label for a relational
   * column, the server-hydrated result for a formula one — which is honest, so
   * those headers stay.
   */
  const fieldAnswer = manualSortingOn && perms.isLoaded && objectName ? perms.getFieldPermissions(objectName) : [];
  const withSortability = (col: any) => {
    if (!manualSortingOn || col.sortable === false) return col;
    const own = fieldAnswer.filter((entry) => entry.field === col.accessorKey);
    if (own.length > 0 && own.every((entry) => !entry.read)) return { ...col, sortable: false };
    const fieldDef = (objectSchema as any)?.fields?.[col.accessorKey];
    // RELATIONAL — unchanged, and deliberately NOT delegated to the platform
    // signal. The projection answers `sortable: true` for a `lookup` (measured:
    // it has a stored column and both runtime doors accept an ORDER BY over
    // it), because the platform's question is whether it can order by the
    // STORED foreign key — which it can. Ours is whether that order means
    // anything next to a column of names, and it does not. Two different
    // questions; folding this one into the signal would hand every relational
    // header its sort click back.
    if (isExpandableFieldType(fieldDef)) return { ...col, sortable: false };
    // A field of the RELATED record: no server sort reaches through a lookup,
    // whether or not the platform signal below was served.
    if (parseRelatedColumn(col.accessorKey, (objectSchema as any)?.fields)) return { ...col, sortable: false };
    // PLATFORM — the served projection is authoritative when it was served.
    // `isPlatformSortableField` is the contract: an entry must EXIST and say
    // `sortable: true`. Absence is a refusal (an unknown name, a dotted path,
    // an unprovisioned audit column), never a default of `true`.
    if (platformSortability) {
      return isPlatformSortableField(platformSortability, col.accessorKey)
        ? col
        : { ...col, sortable: false };
    }
    // NO SIGNAL SERVED — a deployment older than objectstack#10235, or an
    // inline/mock data source. Behaviour is exactly what it was before this
    // card, via the same `@objectstack/spec` set (`SEARCH_VIRTUAL_TYPES`) the
    // platform's own projection is computed from, so the two cannot disagree
    // about `formula`. This branch is a compatibility floor, not a second
    // judge: the moment a backend serves the signal it is unreachable, and it
    // is meant to be deleted when the supported floor passes that release.
    return isUnmaterializedFieldType(fieldDef) ? { ...col, sortable: false } : col;
  };

  /**
   * objectui#12480 — a rich-content cell keeps the grid's one-line row.
   *
   * `data-table` clamps a cell body to one line with `truncate` unless the
   * column is authored `wrap: true`. `truncate` (nowrap + overflow hidden +
   * ellipsis) bounds INLINE content only: it never bounds a body's height. The
   * three rich-content renderers (`markdown`, `html`, `richtext` — the
   * `RICH_TEXT_FIELD_TYPES` table in `@object-ui/fields`) draw a BLOCK document
   * (paragraphs, headings, lists), and blocks stack under nowrap, so one such
   * value grew its whole row to the document's height. Measured in Chromium at
   * 1280 x 900 on HotCRM's `crm_account` shape: one long `description` made its
   * row 456 px tall; the rows after it fell below the scroll box's fold while
   * the footer still counted them, which read as "fewer rows drawn, a gap
   * before the last one". Every other cell renderer stays within one line
   * (measured per type on the same harness; the readings are in the PR).
   *
   * So a rich-content column that is not `wrap: true` wraps its renderer's
   * output in a one-line clamp: the first line of the document shows, the rest
   * is cut. The renderer itself is unchanged (its sanitising pipeline stays the
   * trust boundary), and `wrap: true` keeps the whole document, as authored.
   */
  const withOneLineRichText = (col: any) => {
    if (col.wrap === true || typeof col.cell !== 'function') return col;
    const fieldDef = (col.cellValue && relatedColumn(col.accessorKey)?.def) || (objectSchema as any)?.fields?.[col.accessorKey];
    const { rendererType } = resolveGridCellRendering(fieldDef);
    if (!rendererType || !(RICH_TEXT_FIELD_TYPES as readonly string[]).includes(rendererType)) return col;
    const cell = col.cell;
    return {
      ...col,
      cell: (value: any, row: any) => (
        <div className="line-clamp-1" data-testid="grid-rich-text-one-line">
          {cell(value, row)}
        </div>
      ),
    };
  };

  const applyColumnChrome = (col: any) => withOneLineRichText(withSortability(applyDensity(col)));

  // Calculate frozenColumns: if the USER pinned columns, use their left-pinned
  // count; otherwise fall back to the schema default (freeze the first column).
  // The auto-pinned actions column is intentionally not counted here.
  const declaredFrozenColumns = hasUserPinnedColumns
    ? userLeftPinnedCount
    : (schema.frozenColumns ?? 1);

  // objectstack#40009 — the overlay placement's Actions column carries its own
  // classes and is drawn as it is (`./objectGridRowActionsOverlay`).
  const rightPinned = (col: any) => (col === overlayActionsColumn ? col : {
    ...applyColumnChrome(col),
    className: ['px-3', col.className, rightPinnedClasses].filter(Boolean).join(' '),
    cellClassName: [rowHeightCellClass, col.cellClassName, rightPinnedCellClasses].filter(Boolean).join(' '),
  });

  const orderedColumns = hasPinnedColumns
    ? [...pinnedLeftCols, ...unpinnedCols].map(applyColumnChrome).concat(pinnedRightCols.map(rightPinned))
    : columnsWithActions.map(applyColumnChrome);

  // The floor. With no query to replay there is no honest "all N matching", so
  // the escalation is not offered — the same answer as a match set that does not
  // exist. This is what makes an unfiltered fan-out structurally unreachable
  // rather than merely currently-wired-right: a host that forgets `findParams`
  // loses the affordance, it does not silently get the whole object.
  //
  // ONE condition, consumed by the selection bar below. Do NOT re-spell
  // it at a consumption site — a second copy is how one of them gets missed
  // (objectui#4138, #4464).
  //
  // Nor where the bar's whole offer is a Delete of the caller's own rows, which
  // does not run over "all matching" (`deleteIsOff` above).
  const canOfferSelectAllMatching = !singleSelection && bulkFanoutParams !== null
    && !(deletesOwnRowsByGrant
      && effectiveBulkActions.every((action) => action === 'delete')
      && bulkActionDefs.every((def) => def.operation === 'delete'));

  // Resolve the rows the bulk action should actually operate on. When
  // "select all N matching" is active, fan out a paged find against the
  // current query so we can hand a complete record list to the executor.
  // (Plain function — placed late in the component body where prior renders
  // sometimes short-circuit before reaching it; using useCallback here would
  // tripwire the rules-of-hooks balance.)
  const resolveBulkRows = async (rowsHint: any[]): Promise<any[]> => {
    if (!selectAllMatching) return rowsHint;
    const objectName = schema.objectName;
    if (!dataSource || !objectName) return rowsHint;
    // The floor again, at the point of consumption: the affordance gate above
    // means an escalation cannot be reached without params, and this means it
    // cannot be ACTED on without them either. Same single source, so the two
    // cannot drift.
    if (!bulkFanoutParams) return rowsHint;
    const base = { ...bulkFanoutParams } as Record<string, unknown>;
    delete (base as any).$top;
    delete (base as any).$skip;
    // The cap the bulk bar names to the user when the match set is larger.
    const HARD_CAP = BULK_SELECT_ALL_MATCHING_CAP;
    const PAGE = 500;
    const collected: any[] = [];
    let skip = 0;
    while (collected.length < HARD_CAP) {
      const page = await dataSource.find(objectName, { ...base, $top: PAGE, $skip: skip });
      const items = page.data ?? [];
      if (items.length === 0) break;
      collected.push(...items);
      if (items.length < PAGE) break;
      skip += PAGE;
    }
    return collected.slice(0, HARD_CAP);
  };

  // Bulk action dispatcher — for the implicit 'delete' action, route through
  // the consumer-provided onBulkDelete (which already knows about confirm +
  // refresh). Other actions fall through to the generic action runner.
  //
  // [#3056] Every path that clears the selection must clear BOTH selection
  // sources. `selectedRows` is ours and drives the toolbar; the row checkboxes
  // live inside the data-table and only clear when `selectionResetKey` moves.
  // Bumping one without the other strands the user on a page of ticked rows
  // with no toolbar to act on them — the exact drift `handleBulkDialogClose`
  // below already guards.
  //
  // [#4140] So this is the ONE reset — dispatch, delete, dialog-close AND the
  // selection bar's own `onClearSelection`. The bulk bar sites previously
  // hand-wrote `setSelectedRows([]); setSelectAllMatching(false);`, which is
  // this function minus the key bump: Clear emptied the toolbar and left every
  // checkbox ticked. Never re-implement the reset inline — call this.
  function resetSelection() {
    setSelectedRows([]);
    setSelectAllMatching(false);
    setSelectionResetKey(k => k + 1);
    setCardSelecting(false);
  }

  // objectstack#35883 — the cards' selection. A row is the same row object
  // the table selects, keyed by its id; the selection is the grid's one
  // `selectedRows`, so the page bar's selection face and its actions read it
  // as they read the table's.
  const cardRowKey = (row: any) => row?.id ?? row?._id;
  const toggleCardRow = (row: any) => {
    const key = cardRowKey(row);
    const held = selectedRows.some((r) => cardRowKey(r) === key);
    const next = held ? selectedRows.filter((r) => cardRowKey(r) !== key) : [...selectedRows, row];
    setSelectedRows(next);
    onRowSelect?.(next);
    // Unticking the last card ends the selection.
    if (next.length === 0) setCardSelecting(false);
  };
  const startCardSelection = (row?: any) => {
    setCardSelecting(true);
    if (row && !selectedRows.some((r) => cardRowKey(r) === cardRowKey(row))) toggleCardRow(row);
  };

  // objectstack#45103 — the read after a bulk run that was refused, or whose
  // answer says nothing certain about the rows. It is declared on the
  // data-invalidation bus, the path a successful action's refresh takes (the
  // host's `onRefresh`; a refused action calls none): on a list page the list
  // holds the rows, and `refreshKey` reads only where this grid loads its own.
  const rereadAfterRefusal = () => {
    if (objectName) notifyDataChanged({ objectName });
  };

  /** ADR-0148 D2 — a Delete that covers the caller's own rows alone leaves the others out, counted. */
  const leaveOutOthersRows = (rows: any[]): { own: any[]; notOwned: number } => {
    if (!deletesOwnRowsByGrant) return { own: rows, notOwned: 0 };
    const own = rows.filter((row) => ownDelete.owns(row));
    return { own, notOwned: rows.length - own.length };
  };

  const dispatchBulkAction = (action: string, rows: any[]) => {
    void (async () => {
      const expanded = await resolveBulkRows(rows);
      if (action === CHANGE_OWNER_BULK_ACTION && onBulkChangeOwner) {
        // objectstack#35403 — the host's dialog takes the rows; the server
        // judges each one and reports every row it did not move.
        onBulkChangeOwner(expanded);
        resetSelection();
        return;
      }
      if (action === MOVE_COMPANY_BULK_ACTION && onBulkMoveCompany) {
        onBulkMoveCompany(expanded);
        resetSelection();
        return;
      }
      if (action === 'delete' && onBulkDelete) {
        // [objectui#4420] `userActions.delete.visibleWhen` gates the built-in
        // Delete PER RECORD — the same key, the same fail-closed fold and the
        // same evaluator the row kebab and the rich-def bar already run
        // (`partitionRowsByPredicate`). Applied to the EXPANDED set for the
        // reason #3067 states one line down in `dispatchBulkActionDef`: "select
        // all N matching" pulls in records no on-screen check ever evaluated.
        //
        // The fold directly, NOT `partitionBulkRows` (objectui#11322). That door
        // belongs to bulk ACTIONS and asks the action family's "is a gate
        // declared?" first, which reads a blank `visible` as no gate. This key
        // is a field-rule key: a blank one keeps the fold's own answer and
        // excludes every record, as plugin-list's `ListView` does with the
        // same key.
        //
        // The predicates come from `objectDeletePredicates`, not
        // `deletePredicates`: the latter rides `canDelete`, which folds in the
        // ROW wiring (`onDelete`), and bulk delete rides `onBulkDelete`. A
        // consumer wiring only the bulk handler would otherwise have the
        // author's predicate silently dropped.
        const { own, notOwned } = leaveOutOthersRows(expanded);
        const { eligible, skipped } = partitionRowsByPredicate(
          objectDeletePredicates?.visibleWhen as never,
          own,
          { scope: predicateScope, fields: objectSchema?.fields, label: 'delete' },
        );
        if (skipped === 0 && notOwned === 0) {
          // Nothing was excluded, so there is nothing to report and no reason
          // to change surfaces: the consumer's own delete flow — which owns the
          // confirmation, the toast and the refresh — runs exactly as before.
          // This is also what keeps every object that declares no predicate at
          // all byte-identical to its previous behaviour.
          onBulkDelete(eligible);
          resetSelection();
          return;
        }
        // Something WAS excluded. The run must own up to it, and
        // `BulkActionDialog`'s `bulk-skipped-notice` is the slot built for this
        // shape (objectui#3067) — so the delete is confirmed and executed
        // there, over `eligible` only. Routing it back through `onBulkDelete`
        // instead would put the host's own confirmation dialog behind this
        // one and confirm the same delete twice.
        //
        // `eligible` may be EMPTY, and that case deliberately still opens the
        // dialog: the maintainer ruled a selection where every row is excluded
        // must produce "a legible refusal, not a hidden button whose absence is
        // unexplained". The dialog reports zero affected records beside the
        // skipped notice, and declines to run (see `noEligibleRows` there).
        setActiveBulkDef(builtInDeleteDef(eligible.length));
        setActiveBulkRows(eligible);
        setActiveBulkSkipped(skipped);
        setActiveBulkNotOwned(notOwned);
        return;
      }
      // A string bulk action (e.g. a consumer-registered runner handler)
      // mutated the selected records, usually through a custom API that never
      // touches dataSource.update — so nothing else signals the grid to
      // refetch. On success, reset the selection and refresh so the list
      // reflects the server state (mirrors the delete branch and
      // handleBulkDialogClose).
      const res = await executeAction({ type: action, params: { records: expanded } });
      if (res?.success) {
        resetSelection();
        setRefreshKey(k => k + 1);
      } else {
        // One call for every selected record: it may have written some of them
        // before it was refused. The selection stays, for the retry.
        rereadAfterRefusal();
      }
    })();
  };

  // [objectui#12105] A PROMOTED def's params are its action's, resolved here —
  // when the dialog opens — through the one resolver the record page uses
  // (`resolveActionParam`, `@object-ui/fields`), so a field-backed param
  // (`{ field, objectOverride }`) inherits its type, label, options and picker
  // target instead of drawing a raw text box. The order is the record dialog's:
  // ask the session for its object metadata first, so an `objectOverride`
  // target that has not loaded yet is a wait rather than a refusal; then union
  // this grid's own schema with the session's objects, the grid's FIRST (it is
  // the world this grid renders). An authored def comes back unchanged.
  const resolveDialogParams = async (def: BulkActionDef): Promise<BulkActionDef> => {
    if (!def.actionDef) return def;
    await metadata.ensureType('object').catch(() => []);
    return resolvePromotedBulkParams(def, {
      objectName: objectName ?? '',
      objects: withKnownObjects(objectSchema ? [objectSchema] : undefined, metadata.objects),
      fieldLabel: resolveFieldLabel,
      fieldOptionLabel: resolveFieldOptionLabel,
      locale: uiLanguage,
    });
  };

  // Rich BulkActionDef dispatcher — opens the BulkActionDialog (params →
  // confirm → progress → result). When the user closes the dialog after a
  // run, refresh data so the grid reflects mutations.
  const dispatchBulkActionDef = (def: BulkActionDef, rows: any[]) => {
    void (async () => {
      const expanded = await resolveBulkRows(rows);
      // [#3067] Re-apply `visible` (and the action's `disabled`) to the EXPANDED set, not just the page
      // selection the bar could see: "select all N matching" pulls in records
      // the button's own eligibility check never evaluated, and running the
      // action on those would defeat the gate the author wrote.
      // objectstack#45546 — a field update leaves out the records the caller
      // may not edit; an answer still on the wire is waited for, so a press
      // that outruns it does not write to them.
      if (def.operation === 'update') await recordVerdict.settling();
      const { own, notOwned } = def.operation === 'delete' ? leaveOutOthersRows(expanded) : { own: expanded, notOwned: 0 };
      const { eligible, skipped } = partitionBulkRows(def, own, {
        scope: predicateScope,
        fields: objectSchema?.fields,
        recordVerdict: recordVerdict.current,
      });
      setActiveBulkDef(await resolveDialogParams(def));
      setActiveBulkRows(eligible);
      setActiveBulkSkipped(skipped);
      setActiveBulkNotOwned(notOwned);
    })();
  };

  // Per-record executor for a PROMOTED bulk action (objectui#3002) — one
  // declared object action applied to each selected record through the action
  // runner. The dialog already collected params and took the confirmation, so
  // this dispatch strips both from the def: leaving them on would make the
  // runner re-prompt once per record. Toasts are muted for the same reason —
  // the dialog's progress/result panel is the single report for the whole run.
  // (Plain function for the same reason as `resolveBulkRows` above: this point
  // in the body is past render paths that short-circuit, so a hook here would
  // tripwire the rules-of-hooks balance.)
  // Shared def-key strip for BOTH bulk dispatchers below. The dialog already
  // collected params and took the confirmation, so the dispatch must remove
  // them from the source action — leaving them on would make the runner
  // re-prompt (once per record on the per-record path). Kept in one place so
  // the two dispatchers cannot drift on what gets stripped.
  // [objectstack#44500] A `disabled` that reads the record goes too: the run's
  // rows are the ones it did not hold for (`partitionBulkRows`), and the runner
  // would judge it against the page's record, or none. One that reads no record
  // stays, and the runner answers it.
  const stripCollectedActionKeys = (source: Record<string, any>) => {
    const {
      params: _declaredParams,
      actionParams: _actionParams,
      confirmText: _confirmText,
      confirm: _confirm,
      ...rest
    } = source;
    if (disabledReadsRecord(source)) delete rest.disabled;
    return rest;
  };

  const runBulkActionRecord = async (
    def: BulkActionDef,
    row: Record<string, unknown>,
    params: Record<string, unknown>,
  ): Promise<BulkRecordVerdict | void> => {
    const source = def.actionDef as Record<string, any> | undefined;
    if (!source) return;
    const {
      // A one-shot reveal (2FA code, fresh OAuth secret) is a single-record
      // affordance by construction, and the runner AWAITS acknowledgement —
      // one modal per record would stall the run behind N dialogs.
      resultDialog: _resultDialog,
      ...rest
    } = stripCollectedActionKeys(source);
    // Dispatched with `reportsRefusal` for this one call (the runner's
    // `callContext`): a handler that meets a refusal answers it on
    // `res.refusal` and opens no notice of its own, because the result panel
    // lists every refused record with its own sentence. One notice per record
    // would stack N dialogs on that panel; one shared notice would name one.
    const res = await actionRunner.execute({
      ...rest,
      // `_rowRecord` is the same row-context key the record_row path attaches,
      // so `recordIdParam` / `recordIdField` injection behaves identically.
      params: { ...params, _rowRecord: row },
      toast: { showOnSuccess: false, showOnError: false },
    } as any, { reportsRefusal: true, ...statedActionRecord(rest, objectName, row) });
    // Reject so the executor records this row under its own id in the result
    // (and the error CSV) instead of counting a failed action as succeeded.
    // The refusal's producer-marked `userMessage` rides on the rejection, as
    // on the aggregate path below: the row shows it, and `message` stays the
    // whole text the error CSV keeps (objectstack#34215).
    if (!res?.success) {
      const error = new Error(res?.error || `Action ${def.name} failed`);
      throw res?.userMessage ? Object.assign(error, { userMessage: res.userMessage }) : error;
    }
    // A refused run is a successful evaluation whose answer was no: it wrote
    // nothing, so the executor counts it as refused, never as succeeded, and
    // lists it with this record's own sentence.
    if (res.refusal) return { refusal: { message: res.refusal.message } };
    // A run paused at a screen started and waits for input: nothing says it
    // will finish, so the executor counts it as waiting, never as succeeded
    // (objectstack#36931). Its screen is the flow handler's to show; the
    // console queues every paused record's screen, so each can be reached.
    if (res.paused) return { paused: true };
    // Nor is a run that waits for a timer or an approval done
    // (objectstack#48595).
    if (res.waiting) return { waiting: true };
  };

  // Whole-selection dispatcher for a def that opted into
  // `execution: 'aggregate'` (objectui#3139): ONE runner dispatch carrying
  // every selected id as `params._selectedIds`, so the target endpoint can
  // produce a single aggregate artifact (zip of QR codes, merged PDF…).
  // Unlike the per-record path, `resultDialog` is NOT stripped — the
  // per-record rationale (one modal per record stalls the run) does not
  // apply to a single call, and a one-shot reveal of the aggregate result
  // (download URL, generated codes) is exactly this mode's use case.
  // Nor is the action's success copy: the call ran once, so there is one
  // message, and `reportsSuccess` has the runner hand it over as it would
  // toast it on one record (objectstack#44799). Its texts are localized first,
  // as every surface that dispatches an action does.
  const runBulkActionAggregate = async (
    def: BulkActionDef,
    rows: Array<Record<string, unknown>>,
    params: Record<string, unknown>,
    reportSuccess: (report: AggregateSuccessReport) => void,
    reportVerdict: (verdict: BulkRecordVerdict) => void,
  ): Promise<unknown> => {
    const source = def.actionDef as Record<string, any> | undefined;
    if (!source) return undefined;
    const rest = stripCollectedActionKeys(localizeActionTexts(schema.objectName, source));
    const ids = rows.map((r) => (r.id != null ? String(r.id) : '')).filter(Boolean);
    // Publish the EXPANDED, eligibility-filtered rows the run actually covers
    // — the standing selection effect only carries the current page's ticks,
    // while "select all N matching" and the `visible` partition can both
    // change the real set. Handlers and `${ctx.selection.*}` interpolation
    // read this. The next selection change re-publishes, so no cleanup here.
    updateActionContext({ selectedRecords: rows });
    const res = await actionRunner.execute({
      ...rest,
      params: { ...params, _selectedIds: ids },
      toast: { ...source.toast, showOnError: false },
    } as any, { reportsSuccess: true, reportsRefusal: true });
    if (!res?.success) {
      // The refusal's producer-marked `userMessage` rides on the rejection,
      // so the result reports the ONE outcome for the selection in the words
      // the handler wrote for the user (objectstack#34173). `message` stays
      // the whole text. `recordNotFound` rides with it: the executor then asks
      // which selected records are gone (objectstack#45728).
      throw Object.assign(new Error(res?.error || `Action ${def.name} failed`), {
        ...(res?.userMessage ? { userMessage: res.userMessage } : {}),
        ...(res?.recordNotFound ? { recordNotFound: true as const } : {}),
      });
    }
    // The one run was refused, or paused at a screen: that is its outcome for
    // the whole selection, read as `runBulkActionRecord` reads one record's
    // (objectstack#48192). Neither is a success, so no success is reported.
    if (res.refusal) return reportVerdict({ refusal: { message: res.refusal.message } });
    if (res.paused) return reportVerdict({ paused: true });
    // A run that waits for a timer or an approval is no success either, but
    // the action's own message is still said: its author wrote it for what the
    // press starts ("Submitted for approval"), objectstack#48595.
    if (res.waiting) reportVerdict({ waiting: true });
    if (res.successReport) reportSuccess(res.successReport);
    if (res.waiting) return undefined;
    // The handler's own return value, one level below the action envelope:
    // the executor reads a `BulkActionResult` (`{ succeeded, failed }`) in it
    // per row.
    return readActionPayload(res.data);
  };
  const handleBulkDialogClose = (result?: BulkResult | null) => {
    setActiveBulkDef(null);
    setActiveBulkRows([]);
    setActiveBulkSkipped(0);
    setActiveBulkNotOwned(0);
    // Only reset selection when the run actually changed something. A total
    // failure (0 succeeded — e.g. a "推计划" precondition error) leaves the data
    // untouched, so we keep the selection *and* the toolbar so the user can fix
    // it and retry the same rows. A run that paused at a screen changed
    // something too (its steps before the screen may have written), and its
    // record must not be re-run while its screen waits, so it resets and
    // re-reads like a success (objectstack#36931). So does one that waits for a
    // timer or an approval (objectstack#48595).
    if (result && (result.succeeded > 0 || (result.paused?.length ?? 0) > 0 || (result.waiting?.length ?? 0) > 0)) {
      resetSelection();
      // Trigger refresh via the same path used by single-record mutations.
      setRefreshKey(k => k + 1);
    } else if (result?.aggregateRejection || result?.aggregateUnreadable || result?.aggregateUnconfirmed?.length) {
      // A rejected or unreadable aggregate run is ONE call that may have
      // written rows nobody counted, as may one that left rows unconfirmed,
      // so whoever holds the rows re-reads them. The selection stays, without
      // the rows that left the list: re-running the whole action is the retry,
      // as for a total failure.
      rereadAfterRefusal();
    }
  };

  // Default inline-edit persistence.
  //
  // When a consumer wires `onRowSave` (React host), we defer to it. A
  // declaratively-configured `editable: true` view has no host wiring, so the
  // grid supplies a default that persists each committed cell through its own
  // `dataSource` (objectstack#35827: the table's only save path). Reporting
  // failure is important: the table keeps a record's edits when the save
  // promise rejects and marks the refused cells, so a failed write doesn't
  // silently lose the user's edits.
  // The one place a row's primary key is read for a write. `string`, as
  // `@objectstack/spec` declares every record door — the union this used to
  // annotate was a claim about `any`-typed row data, not a measurement of it
  // (objectui#9333).
  const resolveRecordId = (row: any): string | undefined =>
    row?._id ?? row?.id;

  // ── Optimistic concurrency on the default saves (objectui#12292) ──────────
  //
  // Every save below sends the row's token as `If-Match` (`rowVersionOf`,
  // `rowVersionToSend`), so a write made from a stale row is refused `409`
  // instead of landing over a concurrent one with a 200. A `409` goes to the
  // record surfaces' own conflict dialog, `ConcurrentUpdateDialog` from
  // `@object-ui/plugin-detail`, the one `InlineEditSaveBar` opens. There is no
  // grid-only dialog, and nothing is retried without the user's choice.

  /**
   * Open the conflict dialog and wait for the user's choice. A save still
   * waiting on an earlier dialog is settled as Cancel first, so no save is
   * left waiting on a dialog that is no longer shown.
   */
  /**
   * objectstack#35685 — open the state-change confirm and wait for the
   * answer. A move still waiting on an earlier confirm is answered no first,
   * so no commit is left waiting on a dialog that is no longer shown.
   */
  const askStateChange = (change: StateChangeConfirm): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      stateChangeDecisionRef.current?.(false);
      stateChangeDecisionRef.current = resolve;
      setStateChange(change);
    });
  const settleStateChange = (confirmed: boolean) => {
    const resolve = stateChangeDecisionRef.current;
    stateChangeDecisionRef.current = null;
    setStateChange(null);
    resolve?.(confirmed);
  };

  const askRowConflict = (conflict: ConcurrentUpdateConflict): Promise<RowConflictChoice> =>
    new Promise<RowConflictChoice>((resolve) => {
      rowConflictDecisionRef.current?.('cancel');
      rowConflictDecisionRef.current = resolve;
      setRowConflict(conflict);
    });
  const settleRowConflict = (choice: RowConflictChoice) => {
    const resolve = rowConflictDecisionRef.current;
    rowConflictDecisionRef.current = null;
    setRowConflict(null);
    resolve?.(choice);
  };

  /** The header the user reads over a column, for naming the field in the dialog. */
  const columnHeaderOf = (field: string): string | undefined => {
    const column = (orderedColumns as Array<{ accessorKey?: unknown; header?: unknown }>)
      .find((c) => c?.accessorKey === field);
    return typeof column?.header === 'string' && column.header.length > 0 ? column.header : undefined;
  };

  /**
   * The dialog's payload for one row's 409, in the shape `InlineEditSaveBar`
   * builds for a record's draft: one edited field shows its own before and
   * after; several list each field (`fields`) with its column header and both
   * values, so the dialog never prints the draft map as raw JSON.
   */
  const buildRowConflict = (
    changes: Record<string, any>,
    err: { currentVersion?: string; currentRecord?: Record<string, unknown> | null },
  ): ConcurrentUpdateConflict => {
    const keys = Object.keys(changes);
    const current = err.currentRecord ?? null;
    if (keys.length === 1) {
      const field = keys[0];
      return {
        field,
        label: columnHeaderOf(field),
        pendingValue: changes[field],
        currentValue: current ? current[field] : undefined,
        currentVersion: err.currentVersion,
        currentRecord: current,
      };
    }
    return {
      field: keys.join(', '),
      label: tDetail('detail.concurrentUpdateRecordLabel', { defaultValue: 'this record' }),
      pendingValue: changes,
      currentValue: current ? Object.fromEntries(keys.map((k) => [k, current[k]])) : undefined,
      currentVersion: err.currentVersion,
      currentRecord: current,
      fields: keys.map((k) => ({
        field: k,
        label: columnHeaderOf(k),
        pendingValue: changes[k],
        currentValue: current ? current[k] : undefined,
      })),
    };
  };

  /**
   * Remember what a landed write answered with, for the next save of the same
   * record. A result with no token clears the entry, so that save falls back
   * to the row's own token rather than to an older write's.
   */
  const rememberRowWrite = (id: string, readVersion: string | undefined, sentVersion: string | undefined, result: unknown) => {
    const version = rowVersionOf(result);
    const written = writtenVersionsRef.current;
    if (readVersion && version) written.set(id, writtenAfter(written.get(id), readVersion, sentVersion, version));
    else written.delete(id);
  };

  /**
   * One row's guarded write. Rejects with whatever the data source threw.
   * `guard` is the version to send in place of the one the row implies (an
   * undo's: the version this grid's own write answered). `startedOn` is the
   * row the edit began on, where the table has taken a newer one since.
   */
  const writeRowGuarded = async (
    ds: DataSource,
    resource: string,
    id: string,
    changes: Record<string, any>,
    row: any,
    guard?: string,
    startedOn: any = row,
  ): Promise<unknown> => {
    const readVersion = rowVersionOf(startedOn);
    const ifMatch = guard ?? rowVersionToSend(writtenVersionsRef.current.get(id), readVersion);
    const result = await ds.update(resource, id, changes, ifMatch ? { ifMatch } : undefined);
    rememberRowWrite(id, readVersion, ifMatch, result);
    return result;
  };

  /**
   * After a row's 409, the user's choice on the dialog:
   *  - Overwrite: the same changes, re-keyed to the version the 409 reported
   *    ("I have seen the newer record, apply mine on top"). Resolves `saved`.
   *  - Reload latest: the edit is dropped and the record is declared changed on
   *    the data-invalidation bus, so whoever holds the rows reads them again.
   *    Resolves `reloaded`; nothing was written. `saved` carries the record
   *    the write answered with.
   *  - Cancel: rejects with the 409, so the table keeps the edit and flags the
   *    row as not saved.
   */
  const resolveRowConflict = async (
    ds: DataSource,
    resource: string,
    id: string,
    changes: Record<string, any>,
    row: any,
    err: { currentVersion?: string; currentRecord?: Record<string, unknown> | null },
    beforeReload?: () => void,
  ): Promise<{ outcome: 'saved'; result: unknown } | { outcome: 'reloaded' }> => {
    const choice = await askRowConflict(buildRowConflict(changes, err));
    if (choice === 'cancel') throw err;
    if (choice === 'reload') {
      // objectstack#35685 — a writer holding this record as its own write lets
      // go first, so the reload below reaches the list that holds the rows.
      beforeReload?.();
      notifyDataChanged({ objectName: resource, recordId: String(id) });
      return { outcome: 'reloaded' };
    }
    const currentVersion = typeof err.currentVersion === 'string' && err.currentVersion.length > 0
      ? err.currentVersion
      : undefined;
    const result = await ds.update(
      resource, id, changes, currentVersion ? { ifMatch: currentVersion } : undefined,
    );
    rememberRowWrite(id, rowVersionOf(row), currentVersion, result);
    return { outcome: 'saved', result };
  };

  /**
   * The field rules a row's edits break, refused before anything is sent
   * (objectstack-ai/objectstack#27520): the record form's own rules, judged
   * here so a value the form would refuse never reaches the server. `null`
   * when the edits keep every rule.
   */
  const inlineRuleRefusal = (changes: Record<string, any>): Error | null => {
    const refusals = inlineEditRuleRefusals(
      changes,
      objectSchema?.fields,
      (field) => resolveFieldLabel(objectName ?? '', field, objectSchema?.fields?.[field]?.label || field),
      t,
    );
    return refusals.length > 0 ? inlineRuleRefusalError(refusals) : null;
  };

  /** The lookups of `changes` that point the row at another record whose fields the list draws. */
  const repointedBy = (changes: Record<string, unknown>): string[] =>
    Object.keys(changes).filter((field) => shownRelatedLookups.has(field));
  /**
   * Keep the list from reading again for this grid's own write of a record,
   * until released. A write that points the row at another record answers with
   * that record's id alone, so the columns reading its fields need the row read
   * again: the list is not kept from that one.
   */
  const holdOwnWrite = (id: string, changes: Record<string, unknown>): (() => void) =>
    (repointedBy(changes).length > 0 ? () => {} : ownWrites.hold(objectName!, id));
  /** Draw a record as its landed write left it: `shown` over `row`, then what the write answered. */
  const drawSavedRow = (id: string, changes: Record<string, unknown>, row: any, shown: Record<string, unknown>, answer: unknown): void => {
    // The ref is the patches' one source and moves with the write, not after
    // the render: an undo pressed once this row is drawn, before React's
    // effects ran, reads this patch and not the one it replaced.
    const prev = rowPatchesRef.current;
    const next = new Map(prev);
    const held = prev.get(id);
    const saved = mergeSavedRow(row, shown, answer);
    awaitRelatedRecords(saved, repointedBy(changes), row);
    next.set(id, { base: held && held.row === row ? held.base : row, row: saved });
    rowPatchesRef.current = next;
    setRowPatches(next);
    noteSavedPlace(id, Object.keys(changes));
  };

  /**
   * objectstack#35685 — one select-first write of `changes` on `row`, drawn
   * in place: the list holding the grid lets the write's own bus change go by
   * (held until the write settles, the 409's "keep mine" write included; only
   * "reload latest" lets go first, so that reload reaches the list), and the
   * row alone is redrawn from the write's answer, so no other row is read
   * again and a sorted or grouped row keeps its place until the next load.
   * `shown` is what the row draws for the written fields when it is not
   * `changes` itself (an undo draws a relation as the row read it, and sends
   * its id), and `guard` the `If-Match` to send in place of the one the row
   * implies. Resolves the write's answer, or `reloaded` when nothing was
   * written. Rejects as the write does.
   */
  const writeRowInPlace = async (
    id: string,
    changes: Record<string, any>,
    row: any,
    shown: Record<string, any> = changes,
    guard?: string,
    startedOn: any = row,
  ): Promise<{ outcome: 'saved'; result: unknown } | { outcome: 'reloaded' }> => {
    const releaseOwnWrite = holdOwnWrite(id, changes);
    try {
      let answer: unknown;
      try {
        answer = await writeRowGuarded(dataSource!, objectName!, id, changes, row, guard, startedOn);
      } catch (err) {
        if (!isConcurrentUpdateError(err)) throw err;
        const resolved = await resolveRowConflict(dataSource!, objectName!, id, changes, row, err, releaseOwnWrite);
        if (resolved.outcome === 'reloaded') return resolved;
        answer = resolved.result;
      }
      drawSavedRow(id, changes, row, shown, answer);
      return { outcome: 'saved', result: answer };
    } finally {
      releaseOwnWrite();
    }
  };

  /**
   * objectstack#35689 — where a landed select-first save of `fields` on
   * record `id` leaves it in a grouped grid: a save that wrote a grouping
   * field, or any save on a row already held, keeps the row in the group it
   * was read in until the reader leaves the row (`leaveHeldRows`); any other
   * save is in its group's figures at once, which a server-grouped grid asks
   * its headers for again.
   */
  const noteSavedPlace = (id: string, fields: readonly string[]): void => {
    if (!isGrouped) return;
    const groupingFields = usableGroupingFields(schema.grouping?.fields).map((gf) => gf.field);
    const held = heldInGroupRef.current;
    if (held.has(id)) return;
    if (fields.some((field) => groupingFields.includes(field))) {
      const next = new Set(held);
      next.add(id);
      heldInGroupRef.current = next;
      setHeldInGroup(next);
      return;
    }
    if (serverGroupedFetch) setSavedFigureNonce((n) => n + 1);
  };

  /**
   * objectstack#35685 — the row an undo of record `id` is drawn over: the row
   * the grid draws for it now (a later save's patch over the row it read, or
   * the row a later load brought). `fallback` is the row the save left, for a
   * record no longer among the rows in hand.
   */
  const currentRowOf = (id: string, fallback: any): any => {
    const { data: rows, pages } = loadedRowsRef.current;
    const isRecord = (r: any) => {
      const rid = resolveRecordId(r);
      return rid !== undefined && rid !== null && String(rid) === id;
    };
    const loaded = rows.find(isRecord)
      ?? Object.values(pages).flatMap((page) => page?.rows ?? []).find(isRecord);
    const patch = rowPatchesRef.current.get(id);
    if (loaded === undefined) return patch?.row ?? fallback;
    return patch && patch.base === loaded ? patch.row : loaded;
  };

  /**
   * objectstack#35685 — take back one landed cell save: a new guarded update
   * writing what the record held before it, drawn in place like the save
   * (one more write, so one more audit entry). Its `If-Match` is the version
   * this grid's own newest write of the record answered, never a version a
   * later load read: a change someone else made since then answers 409 and
   * opens the conflict dialog instead of being overwritten. An entry already
   * taken back, by its toast or by Ctrl+Z, does nothing, and one of another
   * object (the grid was pointed elsewhere) is dropped unsent. A refusal is
   * said on a toast; a 409 the user cancels writes nothing and says nothing
   * more. Either way the entry is spent.
   */
  const undoCellSave = async (entry: CellSaveUndo, fallbackRow: any): Promise<void> => {
    if (!dataSource || !objectName || !cellUndoRef.current.take(entry)) return;
    if (entry.objectName !== objectName) return;
    const claim = claimAnswerWarnings(dataSource, { operation: 'update', resource: objectName, id: entry.id });
    try {
      const guard = writtenVersionsRef.current.get(entry.id)?.version ?? entry.version;
      const written = await writeRowInPlace(entry.id, entry.restore, currentRowOf(entry.id, fallbackRow), entry.shown, guard);
      if (written.outcome === 'saved') toastRecordSave(toast, t('actions.undone'), claim.take(undefined));
    } catch (err) {
      if (isConcurrentUpdateError(err)) return;
      console.error('Failed to undo the cell save:', err);
      toast.error(t('table.saveFailed'), { description: err instanceof Error ? err.message : String(err) });
    } finally {
      claim.release();
    }
  };

  // objectstack#45404 — a block pasted into the list, or a range cleared
  // (`./objectGridRangeSave`). A host that saves the rows itself has its own
  // way to write one, and none to write many: its list selects and copies.
  rangeSave.bind({
    objectName,
    objectSchema,
    objectFields,
    dataSource,
    toast,
    labelOf: (field) => relatedColumn(field)?.label ?? fieldLabelOf(field),
    showsField: (column) => !!objectFields?.[column] || relatedColumn(column) !== null,
    stateLabel: stateValueLabel,
    fillable: (name, def) => !fieldStaticallyReadOnlyByHand(def)
      && (!objectName || resolveFieldAffordance('listInlineEdit', perms, objectName, name)),
    recordIdOf: resolveRecordId,
    versionToSend: (id, readVersion) => rowVersionToSend(writtenVersionsRef.current.get(id), readVersion),
    writtenVersion: (id) => writtenVersionsRef.current.get(id)?.version,
    rememberWrite: rememberRowWrite,
    holdOwnWrite,
    drawSaved: drawSavedRow,
    currentRowOf: (id) => currentRowOf(id, undefined),
    undoStack: cellUndoRef.current,
  });

  /** Ctrl+Z (Cmd+Z) on one of this grid's cells: the newest save goes back. */
  const handleUndoKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!hostCellSelection || e.defaultPrevented || !isCellUndoKey(e)) return;
    if (!undoKeyCellOf(e.target, e.currentTarget)) return;
    const entry = cellUndoRef.current.peek();
    if (!entry) return;
    // This grid's key: the console's own Ctrl+Z (its shared undo stack) and
    // the browser's are not reached.
    e.preventDefault();
    e.stopPropagation();
    if (isRangeSaveUndo(entry)) void rangeSave.undoRange(entry);
    else void undoCellSave(entry, undefined);
  };

  const defaultRowSave = async (
    _rowIndex: number,
    changes: Record<string, any>,
    row: any,
    startedOn: any = row,
  ): Promise<void> => {
    if (!dataSource || !objectName) {
      throw new Error('Cannot persist inline edit: no dataSource/objectName configured on the grid.');
    }
    const id = resolveRecordId(row);
    if (id === undefined || id === null) {
      throw new Error('Cannot persist inline edit: row has no id/_id.');
    }
    const refused = inlineRuleRefusal(changes);
    if (refused) throw refused;
    // objectstack-ai/objectstack#28252 — the row's write answer feedback (its
    // warnings and its hook's notice) rides the save toast below, so the
    // write is one toast.
    const claim = claimAnswerWarnings(dataSource, { operation: 'update', resource: objectName, id });
    try {
      // objectstack#35685 — the select-first model: the row redraws in
      // place, and the save can be taken back. What Undo restores is read
      // off the row before the write (relations as their stored ids); a
      // written field the row does not carry offers no Undo at all.
      const key = String(id);
      const restore = captureUpdateUndoData(Object.keys(changes), row, objectSchema?.fields);
      const written = await writeRowInPlace(key, changes, row, changes, undefined, startedOn);
      // A reload re-reads through the bus; there is nothing of ours to show.
      if (written.outcome === 'reloaded') return;
      const feedback = claim.take(undefined);
      if (!restore) {
        toastRecordSave(toast, t('table.saved', { count: 1 }), feedback);
        return;
      }
      const entry: CellSaveUndo = {
        objectName,
        id: key,
        version: rowVersionOf(written.result),
        restore,
        shown: Object.fromEntries(Object.keys(changes).map((field) => [field, row[field]])),
      };
      cellUndoRef.current.push(entry);
      const savedRow = mergeSavedRow(row, changes, written.result);
      toastRecordSave(toast, t('table.saved', { count: 1 }), feedback, {
        label: t('actions.undo'),
        onClick: () => { void undoCellSave(entry, savedRow); },
      });
    } finally {
      claim.release();
    }
  };

  // Determine pagination settings (support both new and legacy formats)
  //
  // "presence enables; an explicit off wins" — the same ONE rule
  // `selectionMode` above obeys (objectui#9837, ruling A-prime, batch #162 item 2).
  //
  // The order of the two arms is the whole ruling. `pagination` declares no off
  // switch of its own (its members are `pageSize` / `pageSizeOptions`), so the
  // deprecated flat `showPagination: false` is the ONLY way an author can turn
  // paging off — and it therefore has to be read BEFORE the object's presence.
  // Before the ruling the presence check ran first and hard-forced `true`,
  // which made `showPagination: false` unreachable the moment the object was
  // written: a block that cannot turn off the thing it names (objectui#9819).
  const paginationEnabled =
    schema.showPagination === false
      ? false // explicit off wins, whatever `pagination` says
      : schema.pagination !== undefined
        ? true // the object's presence asks for paging with its settings
        : (schema.showPagination ?? true); // neither written: today's default
  
  // Through the same resolver as the two seeds above (objectui#9853). This
  // site used `||` and the seeds used `??`, so one authored `pageSize: 0`
  // reached three read points and got two different answers.
  const pageSize = resolvePageSize(schema, DEFAULT_DISPLAY_PAGE_SIZE);

  // Determine search settings
  const searchEnabled = schema.searchableFields !== undefined
    ? schema.searchableFields.length > 0
    : (schema.showSearch !== undefined ? schema.showSearch : true);

  const manualPage = externalManualPagination ? hostPage : serverPage;
  const manualPageSize = externalManualPagination
    ? (hostPageSize ?? serverPageSize)
    : serverPageSize;
  const manualOnPageChange = externalManualPagination
    ? hostOnPageChange
    : setServerPage;
  const manualOnPageSizeChange = externalManualPagination
    ? hostOnPageSizeChange
    : (size: number) => { setServerPageSize(size); setServerPage(1); };

  // Before anyone clicks, the headers show the sort the view was authored with
  // — read from the same `schemaSort` the fetch path above lowers, so the
  // arrow on screen and the `$orderby` on the wire are the same sort. (The
  // retired `defaultSort` fallback is read by neither, objectui#5861.)
  // Without that a view arriving `created_at desc` would show no arrow, and
  // the first click on that column would ask for `asc` on a list that was
  // already `desc`.
  //
  // ⭐ That agreement now covers the SPELLING too (objectui#8961). One used to
  // escape it: since objectui#8767 the fetch path REFUSES a string `sort` and
  // sends no `$orderby`, while {@link parseSchemaSort} went on parsing one, so
  // a grid authored `sort: 'name desc'` painted a descending arrow over rows
  // the server returned in no declared order. That reader now admits only the
  // declared `[{ field, order }]` array — the one spelling the fetch path
  // still lowers — so the arrow on screen and the `$orderby` on the wire read
  // the same key the same way, and a retired spelling lights nothing on either
  // side. What did NOT move is the wire shape: the array arm still lowers to
  // this block's own `"field order"` join string, and the shared sink's
  // `{field: direction}` map stays declined (see {@link toOrderByClause}).
  //
  // A plain expression, not a `useMemo`: this sits below the component's early
  // returns, where a hook would be skipped on some renders and change the hook
  // order. Parsing at most a handful of sort keys costs nothing worth a hook.
  const declaredSort = parseSchemaSort(schemaSort);
  /**
   * [#5729] The RESTORE leg of objectstack#10235's contract, and the guard
   * that keeps the personalization PUT off an unsortable column.
   *
   * Withholding the header click (see `withSortability`) stops a NEW sort on
   * such a column from ever being created — `DataTable` emits `onSortChange`
   * only out of `handleSort`, which is itself gated on `col.sortable !== false`
   * — but it says nothing about a sort that is ALREADY in stored view state,
   * persisted before the signal existed. Replayed, that entry would put a
   * refused `$orderby` on the wire, paint an active-sort arrow on a header
   * that offers no click, and ride along into the next sort the host stores
   * for an unrelated reason — the exact half-fix where the affordance is gone
   * and the write still fires.
   *
   * So both directions run through the same filter: what the grid RENDERS the
   * sort state as, and what it EMITS back to whoever persists it. A stale
   * entry is inert on arrival and is dropped the first time anything writes
   * the sort back. Only under a served projection — with no signal there is no
   * verdict to filter by, and the pre-objectstack-ai/objectstack#10235 behaviour stands unchanged.
   */
  const rawManualSort: TableSortItem[] = externalManualPagination
    ? (hostSort ?? [])
    : (headerSort ?? declaredSort);
  const manualSort: TableSortItem[] = platformSortability
    ? filterPlatformSortableSort(rawManualSort, platformSortability)
    : rawManualSort;
  const rawManualOnSortChange = externalManualPagination
    ? hostOnSortChange
    : setHeaderSort;
  // Wrap only when there is BOTH a projection to judge by and a handler to
  // wrap. Manufacturing a function where the host offered none would flip
  // `DataTable`'s `sortingEnabled` (`!manualSorting || !!onSortChange`) from
  // false to true and hand sort clicks to a host that never asked for them.
  const manualOnSortChange = platformSortability && rawManualOnSortChange
    ? (next: TableSortItem[]) => rawManualOnSortChange(
        filterPlatformSortableSort(next, platformSortability),
      )
    : rawManualOnSortChange;

  // The search term, in whichever server mode applies. When a parent owns the
  // rows it owns the term too (ListView already does, from its own toolbar —
  // which is why it passes `showSearch: false` and no box is rendered here),
  // and so does a parent that hands down `search` (`hostOwnsSearch`); else the
  // box writes `searchTerm`. Either way the effect above turns the term into
  // `$search` when this grid fetches. A parent that owns the term but offers
  // no `onSearchChange` gets NO box rather than one that cannot change it.
  const manualSearch = querySearchTerm;
  const manualOnSearchChange = hostOwnsSearch
    ? hostOnSearchChange
    : setSearchTerm;

  // objectstack#36897 — a column the host draws (`hostCells`, by column
  // field) takes the host's cell in place of its own. One rule for the table
  // and the phone card face (objectstack#40579).
  const hostCellOf = (key: unknown) =>
    hostCells && typeof key === 'string' && Object.prototype.hasOwnProperty.call(hostCells, key)
      ? hostCells[key]
      : undefined;
  const withHostCells = <C extends { accessorKey?: unknown }>(cols: C[]): C[] =>
    hostCells
      ? cols.map((c) => {
          const draw = hostCellOf(c?.accessorKey);
          return draw ? { ...c, cell: (value: any, row: any) => draw(value, row) } : c;
        })
      : cols;

  // objectui#13330 — the host's node beside each row's title (`rowAdornment`):
  // in the declared name field's column when one is shown, else the first
  // shown column. After the cell's own content, never in place of it.
  // objectstack#36897 — the host's own cells (`hostCells`), by column field.
  const hostCelledColumns = withHostCells(orderedColumns as any[]);
  const tableColumns = (() => {
    if (!rowAdornment) return hostCelledColumns;
    const declaredTitle = declaredNameField(objectSchema);
    const shown = (hostCelledColumns as any[]).filter((c) => c?.accessorKey !== '_actions');
    const titleColumn =
      (typeof declaredTitle === 'string' && declaredTitle !== ''
        ? shown.find((c) => c.accessorKey === declaredTitle)
        : undefined) ?? shown[0];
    if (!titleColumn) return hostCelledColumns;
    const cell = titleColumn.cell;
    const adorned = {
      ...titleColumn,
      cell: (value: any, row: any) => {
        const own = typeof cell === 'function' ? cell(value, row) : String(coerceToSafeValue(value) ?? '');
        const extra = rowAdornment(row);
        if (extra === null || extra === undefined || extra === false) return own;
        return (
          <span className="flex min-w-0 items-center gap-1.5" data-testid="grid-row-adornment">
            <span className="min-w-0 truncate">{own}</span>
            {extra}
          </span>
        );
      },
    };
    return (hostCelledColumns as any[]).map((c) => (c === titleColumn ? adorned : c));
  })();

  // objectstack#36290 — the card a cell's 「Change history」 item opened
  // (`fieldHistoryAt`, declared with the grid's other state above).
  const fieldHistoryPopover = fieldHistoryAt && dataSource && schema.objectName ? (
    <FieldHistoryPopover
      key={`${fieldHistoryAt.recordId}:${fieldHistoryAt.field}`}
      at={{ x: fieldHistoryAt.x, y: fieldHistoryAt.y }}
      onClose={() => setFieldHistoryAt(null)}
      dataSource={dataSource}
      objectName={schema.objectName}
      recordId={fieldHistoryAt.recordId}
      field={fieldHistoryAt.field}
      objectSchema={objectSchema}
    />
  ) : null;

  /** What a press on a row opens: the record it leads to (`rowRecordLink`), else its own. */
  const openRow = (row: any, event?: any): void => {
    const lead = rowRecordLink?.(row);
    if (lead) lead.open(event);
    else navigation.handleClick(row, event);
  };

  /**
   * objectstack#28434 — what a right-click (or the context-menu key) on a row
   * opens; `data-table` owns the menu and calls this for its items.
   *
   * - A row inside a selection of two or more: the selection's menu — the
   *   bulk actions `BulkActionBar` offers, through the bar's own resolver and
   *   the bar's own dispatchers, plus count and Clear. Never a single-record
   *   action.
   * - Any other row: Open (the row click), Open in new tab (the record URL
   *   the row's link cell draws, when the host publishes one), then every
   *   action the row's "⋮" cell offers, from the props that cell renders with.
   * - A row with no action, on a grid whose rows cannot be selected, keeps the
   *   browser's menu: the menu is a second way to reach the row's actions, not
   *   a new surface.
   */
  const renderRowContextMenu = (
    row: any,
    context: {
      selected: boolean;
      column?: string;
      cell?: { copy?: () => void; paste?: () => void; clear?: () => void };
    },
  ): React.ReactNode => {
    if (context.selected && selectedRows.length >= 2) {
      return (
        <SelectionContextMenuItems
          selectedRows={selectedRows}
          actions={drawnBulkActions}
          actionDefs={drawnBulkDefs}
          objectFields={objectSchema?.fields}
          recordVerdicts={recordVerdict}
          allMatchingSelected={selectAllMatching}
          totalMatching={canOfferSelectAllMatching ? resolvedTotalMatching : undefined}
          onAction={dispatchBulkAction}
          onActionDef={dispatchBulkActionDef}
          onClearSelection={resetSelection}
        />
      );
    }
    const recordId = rowRecordId(row);
    // objectstack#36290 — the change history of the field whose cell the menu
    // opened on: a field the object declares, whose changes are recorded with
    // their values, that the reader may read, on a stored record. Offered on
    // any table that reads its rows from a data source, row actions or none.
    const historyField =
      context.column
      && typeof dataSource?.find === 'function'
      && schema.objectName
      && recordId != null && recordId !== ''
      && Object.prototype.hasOwnProperty.call(objectSchema?.fields ?? {}, context.column)
      && fieldHistoryOffered(perms, schema.objectName, context.column, objectSchema)
        ? context.column
        : null;
    const onFieldHistory = historyField
      ? (at: { x: number; y: number }) =>
          setFieldHistoryAt({ recordId: String(recordId), field: historyField, ...at })
      : undefined;
    // objectstack#36289 — the data cell's own Copy, Paste and Clear, as the
    // table offers them; Paste only for a field type pasted text can stand
    // for (`pastesFromText`).
    const cellFieldType = context.column
      && Object.prototype.hasOwnProperty.call(objectSchema?.fields ?? {}, context.column)
      ? (objectSchema as any).fields[context.column]?.type
      : undefined;
    const cell = context.cell ? { ...context.cell, pasteable: pastesFromText(cellFieldType) } : undefined;
    // Something the cell can be changed by: what makes a cell's own section
    // worth replacing the browser's menu for (its Copy alone is not).
    const cellWrites = !!cell && ((!!cell.paste && cell.pasteable) || !!cell.clear);
    // The browser's menu stays on a table that offers no row action at all and
    // whose rows cannot be selected — a face-level answer, so a row whose own
    // actions are all hidden by their predicates still opens Open / Open in
    // new tab like its neighbours — unless the cell offers its field's history
    // or a change of its value.
    if (!tableOffersRowActions && !selectionMode && !onFieldHistory && !cellWrites) return null;
    const newTabHref =
      schema.objectName && recordId != null && recordId !== '' && recordLinkHost?.recordHref
        ? recordLinkHost.recordHref(schema.objectName, recordId)
        : null;
    // Open is what a click on the row does (on a list whose rows lead to
    // another record, the row's own record, objectstack#46178): a host's `onRowClick` owns it
    // outright, otherwise the navigation config does, and `none` opens nothing.
    // A host that says its row click opens nothing (`rowOpensRecord: false`,
    // objectstack#33317) gets neither Open nor Open in new tab.
    const opens = rowOpensRecord !== false
      && (!!onRowClick || (navigation.mode !== 'none' && !schema.navigation?.preventNavigation));
    const openHref = rowOpensRecord === false ? null : newTabHref;
    // Nothing at all to list for this row: no Open, no URL, no history, no
    // change of the cell, no action.
    if (!opens && !openHref && !onFieldHistory && !cellWrites && !rowOffersAction(row)) return null;
    return (
      <RowContextMenuItems
        // This menu's own Open is the row's record, so the "⋮" item of it is left out.
        menu={{ ...rowActionMenuProps(row), onOpen: undefined }}
        onOpen={opens ? () => navigation.handleClick(row) : undefined}
        newTabHref={openHref}
        onFieldHistory={onFieldHistory}
        cell={cell}
      />
    );
  };

  // objectstack#35678 — the selection bar: one bar for every face of every
  // grid, floated at the bottom centre of the face's scroller. The flat table
  // floats it itself (`floatingBar`), above its summary row and with room after
  // its last row; every other face floats it in `FloatingSelectionBarAnchor`.
  // On the list page, where rows draw no actions of their own (#35554), one
  // selected record offers that record's actions; elsewhere the row keeps its
  // own menu and the bar offers the bulk actions at any count.
  // objectstack#35883 — a card selection opened by 「Select」 shows the bar
  // before its first card is ticked, so its 「×」 ends it.
  const selecting = selectedRows.length > 0 || cardSelecting;
  const selectionBar = selecting ? (
    <BulkActionBar
      selectedRows={selectedRows}
      singleRowMenu={listPageGrid && selectedRows.length === 1 ? { ...rowActionMenuProps(selectedRows[0]), onOpen: undefined } : undefined}
      actions={drawnBulkActions}
      actionDefs={drawnBulkDefs}
      pinned={selectionBarOrder.pinned}
      objectFields={objectSchema?.fields}
      recordVerdicts={recordVerdict}
      onAction={dispatchBulkAction}
      onActionDef={dispatchBulkActionDef}
      onClearSelection={resetSelection}
      pageSize={data.length}
      totalMatching={canOfferSelectAllMatching ? resolvedTotalMatching : undefined}
      allMatchingSelected={selectAllMatching}
      onSelectAllMatching={canOfferSelectAllMatching ? () => setSelectAllMatching(true) : undefined}
      open={cardSelecting}
    />
  ) : null;
  // The room a face that is not the table keeps at its scroller's end while
  // the bar floats there, so its last row scrolls clear of the bar.
  const selectionBarClearance = selecting ? 'pb-16' : undefined;

  // objectstack#35548 — the column summaries as the table's own last row, each
  // under its column, led by the count of the records they summarise. A host
  // that draws them itself (`onColumnSummaryChange`) gets no row here.
  const summaryRow: ObjectGridDataTableSchema['summaryRow'] = (hasSummary || residentRowDrawn) && !onColumnSummaryChange
    ? {
        // objectstack#39270 — no count lead while the rows are a window with
        // more to load: the loaded length is not the set's count.
        lead: hostCountIsWindow
          ? undefined
          : summaryRowLead
          ? summaryRowLead(typeof resolvedTotalMatching === 'number' ? resolvedTotalMatching : data.length)
          : t('grid.summary.countLead', {
            value: (typeof resolvedTotalMatching === 'number' ? resolvedTotalMatching : data.length).toLocaleString(displayLocale),
          }),
        cells: residentRowDrawn
          ? Object.fromEntries(tableColumns.flatMap((col: { accessorKey: string }) => {
              const field = col.accessorKey;
              const def = objectFields?.[field] as Parameters<typeof offeredColumnSummaries>[0];
              const summary = summaries.get(field);
              if (!def && !summary) return [];
              return [[field, (
                <SummaryCellPicker
                  field={field}
                  figure={summary}
                  current={summaryTypes.get(field)}
                  offered={offeredColumnSummaries(def)}
                  temporal={isTemporalSummaryField(def)}
                  align={(col as { align?: 'left' | 'center' | 'right' }).align}
                  onPick={onColumnSummaryPick && def && (!pickableSummaryFields || pickableSummaryFields.has(field))
                    ? pickColumnSummary
                    : undefined}
                  t={summaryT}
                />
              )]];
            }))
          : Object.fromEntries(Array.from(summaries, ([key, summary]) => [key, summary.label])),
      }
    : undefined;
  // objectstack#35685 — a row a select-first save redrew, in place of the row
  // the grid read, while that read is the one held.
  const patchedRowOf = (row: any): any => {
    if (rowPatches.size === 0) return row;
    const id = resolveRecordId(row);
    const patch = id === undefined || id === null ? undefined : rowPatches.get(String(id));
    return patch && patch.base === row ? patch.row : row;
  };
  // The patched copy of a row list is kept per list and patch set, so a render
  // that changes neither hands the table the same array (a cost, not a contract).
  const patchedRows = (rows: any[]): any[] => {
    if (rowPatches.size === 0) return rows;
    const cached = patchedRowsCacheRef.current.get(rows);
    if (cached && cached.patches === rowPatches) return cached.rows;
    const next = rows.map(patchedRowOf);
    patchedRowsCacheRef.current.set(rows, { patches: rowPatches, rows: next });
    return next;
  };

  const dataTableSchema: ObjectGridDataTableSchema = {
    type: 'data-table',
    // objectstack#42612 — no caption: `label` (or the deprecated `title`) is
    // the grid's title, drawn above the rows (`gridTitle`), so a caption would
    // repeat it under the last row.
    caption: undefined,
    columns: tableColumns,
    data: patchedRows(data),
    summaryRow,
    floatingBar: selectionBar ?? undefined,
    // objectstack#35554 — a host that loads window by window draws no pager.
    pagination: paginationEnabled && !onLoadMore,
    pageSize: manualPaginationOn ? manualPageSize : pageSize,
    // Rows-per-page selector options sourced from view metadata
    // (schema.pagination.pageSizeOptions). When absent the DataTable falls back
    // to its built-in list. This is what makes the single, server-driven pager
    // expose the configured 50/100/200/500 choices instead of a second control.
    pageSizeOptions: schema.pagination?.pageSizeOptions,
    // In server mode `data` IS the current page; tell DataTable to render it
    // as-is and drive paging via the callbacks below using the real match total.
    manualPagination: manualPaginationOn,
    rowCount: manualPaginationOn ? resolvedTotalMatching : undefined,
    page: manualPaginationOn ? manualPage : undefined,
    onPageChange: manualPaginationOn ? manualOnPageChange : undefined,
    onPageSizeChange: manualPaginationOn ? manualOnPageSizeChange : undefined,
    manualSorting: manualSortingOn,
    sort: manualSortingOn ? manualSort : undefined,
    onSortChange: manualSortingOn ? manualOnSortChange : undefined,
    searchable: searchEnabled,
    manualSearch: manualSearchOn,
    search: manualSearchOn ? manualSearch : undefined,
    onSearchChange: manualSearchOn ? manualOnSearchChange : undefined,
    selectable: selectionMode,
    // ObjectGrid surfaces the selection via its own selection bar
    // (count + Clear + actions). Suppress the data-table's built-in
    // "N selected" toolbar so it doesn't render a duplicate, orphaned row
    // above the table when search/export are handled by the outer toolbar.
    showSelectionCount: false,
    sortable: true,
    // The table's own CSV button follows the object's export verdict too
    // (objectstack#35619): `operations.export` asks for it, the object allows it.
    exportable: operations?.export && objectExportOffered,
    // Flat list view: drop the rounded outer frame so the table sits flush
    // beneath the toolbar's `border-b`. Matches the Airtable-style grouped
    // mode introduced for `buildGroupedTableSchema`. Metadata can re-enable
    // the frame by setting `borderless: false` on the schema.
    borderless: true,
    // RowActionMenu column (from columnsWithActions) already handles edit/delete
    // actions via onEdit/onDelete props. Only enable DataTable's built-in action
    // column for inline-editing save/cancel (editable grids with onRowSave).
    //
    // [#5143] …which is exactly why it follows `inlineEditable` and not the raw
    // schema key. This column's ONLY populated state is the save/cancel pair,
    // shown when a row has pending changes: ObjectGrid never passes DataTable
    // the `onRowEdit`/`onRowDelete`/`rowActionDefs` its built-in menu needs
    // (they go to `columnsWithActions` instead), so `DataTableRowActionsMenu`
    // renders `null` here on every row. Gate the editing but not this column and
    // a read-only principal gets a permanently empty trailing column plus its
    // header — a grid shape that has never existed, since a schema WITHOUT
    // `editable` produces no such column today. Following the same verdict is
    // what makes the gated grid identical to the non-editable one.
    rowActions: !!(inlineEditable && hasActions),
    // `resizable` alone (objectui#6152 round 7): the legacy `resizableColumns`
    // spelling is retired on both faces and by `@objectstack/spec` 17.7.0, so
    // it is no longer read here. (`resizableColumns` on the left is DataTable's
    // own prop, a different block's key.)
    resizableColumns: schema.resizable ?? true,
    reorderableColumns: schema.reorderableColumns ?? false,
    // [#5143] The authored key ∧ this principal's write verdict on the object.
    editable: inlineEditable,
    // objectstack#27365 — …∧ the server's record-grained `update` verdict for
    // THIS row, read through the very accessor the row kebab reads
    // (`resolveRowRecordCrudAffordance` over `recordVerdict`), so the cells and
    // the kebab give one answer for one row. Unknown (no answer yet, a failed
    // probe, a row with no id) keeps the object-level answer: fail open, never
    // over-hide. `editable` above is still the gate, so this only narrows.
    isRowEditable: inlineEditable
      ? (row: any) => resolveRowRecordCrudAffordance(inlineEditable, recordVerdict(rowRecordId(row), 'update'))
      : undefined,
    // In-place cell editor: render the dedicated @object-ui/fields widget for
    // the field's type — the SAME control the form uses (select→dropdown,
    // boolean→checkbox, date→date picker, multi-select, …). Returning null lets
    // DataTable fall back to its built-in text/number/date inputs. Discrete
    // pickers commit-and-close on choose; everything else stages and closes when
    // the user moves on.
    // [#5143] Same verdict as `editable` above: withholding the mode but still
    // handing DataTable an editor factory would leave the built-in fallback
    // editors as the only reachable ones if any future path re-opened the mode.
    renderCellEditor: inlineEditable
      ? (ctx: { column: any; row: any; pendingRow: any; value: any; stage: (v: any) => void; commit: (v?: any) => void }) => {
          const fieldDef = (objectSchema as any)?.fields?.[ctx.column?.accessorKey];
          // objectstack#36023 — a rich-content field edits in a panel under the cell.
          if (!fieldDef || !(hasFieldEditWidget(fieldDef.type) || hasInCellPanelEditWidget(fieldDef.type))) return null;
          // objectstack#35688 — a `select` declared `multiple` draws the multi-select
          // check list (`SelectField` hands it to `MultiSelectField`): each check
          // stages, and the edit is saved when the user moves on.
          const discrete = DISCRETE_EDIT_TYPES.has(fieldDef.type) && !fieldDef.multiple;
          // A text field a quantity points at edits in the unit picker, as in the form.
          let field: any = withObjectUnitCode({ name: ctx.column.accessorKey, ...fieldDef }, ctx.column.accessorKey, (objectSchema as any).fields);
          // State-machine-aware: a field bound to a `state_machine` validation
          // only offers transitions valid from the current value, so the editor
          // can't stage an edit the server would reject (e.g. done → in_review).
          const reachable = stateMachineNextValues(objectSchema, ctx.column.accessorKey, ctx.value);
          if (reachable && Array.isArray(field.options)) {
            field = {
              ...field,
              options: field.options.filter((o: any) => reachable.has(String(o?.value ?? o))),
            };
          }
          return (
            // objectstack#35688 — the editor draws on a layer over the cell; this
            // sets how wide the layer starts for the field's type.
            <div className={cellEditorWidthClass(fieldDef.type)}>
            <FieldEditWidget
              field={field}
              value={ctx.value}
              onChange={(v: any) => (discrete ? ctx.commit(v) : ctx.stage(v))}
              // The record a dependent widget scopes itself by (objectui#7165,
              // finished by objectui#7188). `LookupField` resolves
              // `dependentValues ?? {}`, so this prop is the only channel that
              // can carry a record. The chain used to end
              // `?? ctx.formValues ?? ctx.data`, but `SchemaRendererContextType`
              // declares exactly `dataSource` / `debug` / `debugFlags` /
              // `apiFetch`, so that tail was unconditionally empty repo-wide and
              // has been retired (objectui#7206) — which is why the repair is
              // this prop and could not have been a provider. A grid that supplied none of the three rendered every
              // `dependsOn` column as a permanently gated, disabled trigger
              // ("Select region first") even when the row carried the parent —
              // a field that could never be filled, with no diagnostic. PR
              // objectui#2216 gave the FORM renderer exactly this injection (its
              // LIVE watched record); the other half — every picker taking the
              // `dependsOn` chain as a hard `baseFilter` — is host-independent
              // and was already live here, so this line supplies a missing INPUT
              // and re-implements no cascade.
              //
              // `pendingRow` is the PERSISTED row shallow-merged with this row's
              // STAGED, unsaved edits (`data-table` builds it from its
              // `pendingChanges`), so a parent edited in the same row re-scopes
              // the child before anything is saved — the form's semantics.
              // `ctx.row` alone was #7165's interim and scoped by the SAVED
              // parent. `pendingRow` is a REQUIRED member of the declared
              // context (`@object-ui/types`, `bf97b98c8` + #7188), so the
              // `?? ctx.row` never selects for a conforming host; it is spelled
              // so a context handed to this factory WITHOUT it degrades to the
              // saved-row scoping rather than to `{}` — gated forever — and it
              // is the spelling objectui#7188's ruling chose.
              dependentValues={ctx.pendingRow ?? ctx.row}
              // objectstack#35688 — the cell editor's face: pickers open at once,
              // and a calendar day or a swatch ends the edit.
              inCell
              // objectstack#39988 — a typed figure stays on the side the
              // column draws its cells on, so the value does not jump when
              // the editor opens.
              inCellAlign={ctx.column?.align === 'right' ? 'end' : 'start'}
              onCommit={() => ctx.commit()}
            />
            </div>
          );
        }
      : undefined,
    // objectui#11068 — arrow-key cell navigation on the WAI-ARIA grid pattern:
    // the data cells become ONE roving Tab stop that the arrows move (the
    // behaviour is `data-table`'s, documented on `DataTableSchema`). The
    // declared default is "on when `editable`", and the `editable` that counts
    // is the one this grid renders — `inlineEditable`, the authored key AND the
    // viewer's write verdict (#5143), the same value handed down above. So a
    // grid that renders read-only keeps every cell its own Tab stop unless the
    // author writes `true`. On an editable grid the select-first model is the
    // model (objectstack#36270, the only one since objectstack#35827) and
    // data-table keeps navigation on under it (`keyboardNavigationProp ||
    // selectFirst`), so an explicit `false` has no effect there.
    // Not an alias fallback: the right side is the key's own default.
    keyboardNavigation: schema.keyboardNavigation ?? inlineEditable,
    // The toolbar sits on the grid's own inset, as its cells do (`px-3`),
    // never flush against the view's edge (objectstack-ai/objectstack#27520).
    // objectstack#35548 / #36048 — a 36px header at 13px over faint row and column lines.
    className: ['[&>[data-slot=table-toolbar]]:px-3 [&>[data-slot=table-toolbar]]:pt-2', OBJECT_GRID_TABLE_DENSITY, schema.className].filter(Boolean).join(' '),
    cellClassName: rowHeightMode === 'compact'
      ? 'px-3 py-1 text-sm leading-tight'
      : rowHeightMode === 'short'
        ? 'px-3 py-1 text-sm leading-normal'
        : rowHeightMode === 'tall'
          ? 'px-3 py-2.5 text-sm'
          : rowHeightMode === 'extra_tall'
            ? 'px-3 py-3.5 text-sm leading-relaxed'
            : 'px-3 py-1.5 text-sm leading-normal',
    // objectui#12423 — row numbers only where a host opts in (objectstack#35663).
    showRowNumbers: hostShowRowNumbers ?? false,
    // [#5148] The authored request ∧ the principal's verdict — the conjunction
    // #5143 spelled for `editable` and #4646 / PR #5145 spelled for the
    // related-list "+ New" (`objectCanCreate = affordances.create ∧
    // can(obj,'create')`), with the operation moved to `create`.
    //
    // The authored key stays the gate's LEFT half, so this narrows and never
    // widens: no verdict can turn the add row ON for a grid that did not ask
    // for it, and a grid declaring no `operations` at all keeps falling through
    // the `{ update: !!onEdit, delete: !!onDelete }` default that carries no
    // `create` key.
    //
    // Fail-open, like every sibling gate in this file. `can()` answers `true`
    // with no `PermissionProvider` mounted, and `permissionCreate` is
    // `undefined` when no object name resolved (element/inline data source) —
    // both leave today's behaviour exactly as it was. That fallback is
    // load-bearing rather than incidental: `plugin-designer`'s `FieldDesigner`
    // and `ObjectManager` both build grids with `operations: { create: true,
    // update: true, delete: true }` when not read-only, and those surfaces
    // typically render with no provider. Pinned by test `d` in
    // `addRowCreatePermissionGate.test.tsx`.
    //
    // The object-level layers stop here deliberately. `resolveCrudAffordances`
    // also emits `createPredicates`, but PR #5145 binds those ONCE PER TOOLBAR
    // against the host record in scope — an add-record row is not a toolbar and
    // has no record to bind, and that precedent surfaces predicates only AFTER
    // the object-level verdict passed. The conjunct that was missing here is
    // that verdict, which is what this adds.
    showAddRow: !!operations?.create && addRowGranted,
    onAddRecord: onAddRecord,
    rowClassName: schema.rowColor || rowTint || schema.conditionalFormatting?.length
      ? (row: any, _idx: number) => ruleRowLook(rowTintClassOf(row), getRowStyle(row)).className
      : undefined,
    rowStyle: schema.conditionalFormatting?.length
      ? (row: any, _idx: number) => ruleRowLook(undefined, getRowStyle(row)).style
      : undefined,
    frozenColumns: declaredFrozenColumns,
    onSelectionChange: (rows: any[]) => {
      setSelectedRows(rows);
      onRowSelect?.(rows);
    },
    selectionResetKey,
    onRowClick: openRow,
    ...(rowRecordLink ? { onRowOpen: (row: any) => navigation.handleClick(row) } : {}),
    renderRowContextMenu,
    onCellChange: onCellChange,
    // Install a dataSource-backed default only when the consumer did NOT wire
    // its own handler, so declarative `editable: true` views still persist.
    onRowSave: onRowSave ?? defaultRowSave,
    onColumnResize: (columnKey: string, width: number) => {
      saveColumnState({
        ...columnState,
        widths: { ...columnState.widths, [columnKey]: width },
      });
    },
    // objectui#6175: the renderer invokes `onColumnsReorder` (with the `s`) —
    // `data-table.tsx:handleColumnDrop` — and has never invoked the singular
    // `onColumnReorder` this used to emit, so reorders were never persisted.
    // Producer-side fix (AGENTS #0.1: fix the producer, don't teach the renderer
    // a second spelling), which retires nothing: `onColumnReorder` stays declared
    // on `DataTableSchema` and stays unwired, exactly as the RuntimeOnlyDeclared
    // ledger records it. Which of the two declared spellings survives is still an
    // open ruling and is deliberately NOT settled here.
    // objectstack#35955 — the column menu's "Hide column", to the host that
    // keeps the columns shown.
    ...(hostOnColumnHide ? { onColumnHide: hostOnColumnHide } : {}),
    ...(hostOnColumnFilter ? { onColumnFilter: hostOnColumnFilter } : {}),
    onColumnsReorder: (newColumns: any[]) => {
      const order = newColumns
        .map((c) => c?.accessorKey)
        .filter((key): key is string => typeof key === 'string' && key.length > 0);
      saveColumnState({
        ...columnState,
        order,
      });
    },
  };

  // Shared column widths for the grouped view. Each per-group sub-table would
  // otherwise auto-size its columns from its own (often 1–2) rows, so columns
  // never line up between groups and each group gets its own horizontal
  // scrollbar. Pre-computing explicit widths from the FULL dataset (same
  // heuristic as DataTable's autosize) keeps every group's columns aligned and
  // lets them share ONE horizontal scrollbar provided by the wrapper below.
  const groupedColumnWidths: Record<string, number | string> = {};
  for (const col of orderedColumns as any[]) {
    const key = col.accessorKey;
    if (!key) continue;
    const saved = columnState.widths?.[key];
    if (saved) { groupedColumnWidths[key] = saved; continue; }
    if (col.width) { groupedColumnWidths[key] = col.width; continue; }
    // `fitContent` columns (row actions) hug their content — leave them out so
    // they aren't pinned to the 80px char-estimate floor and clipped in
    // grouped mode the same way they were in the flat list.
    //
    // Read WITHOUT a cast since objectui#6424 (maintainer ruling 2026-08-29,
    // option 甲): `TableColumn` declares `fitContent` now, so the key this
    // renderer honours is the key the published type admits. ⚠️ Read the
    // narrowness of that claim: the cast was already buying ZERO type safety
    // here, because `col` is `any` either way — `applyColumnChrome` is
    // `(col: any)`, so `orderedColumns` is `any[]` and the loop above widens it
    // a second time. This read is unchecked for that reason, not for want of a
    // declaration, and typing it is the separate question the `as any[]` on the
    // loop belongs to (objectui#6459). Removing the cast changed no type.
    if (col.fitContent) continue;
    let maxLen = String(col.header ?? '').length;
    for (const row of data.slice(0, 50)) {
      const v = row?.[key];
      const len = v != null ? String(v).length : 0;
      if (len > maxLen) maxLen = len;
    }
    groupedColumnWidths[key] = Math.min(400, Math.max(80, maxLen * 8 + 48));
  }

  /** Build a per-group data-table schema (inherits everything except data & pagination). */
  // objectui#12620 — a grouped grid is ONE table: one header, and per group a
  // band row followed by the group's rows (`rowGroups`, drawn by `data-table`).
  // Columns are one set of widths for every band because they are one table;
  // the explicit widths below keep each column's width stable while bands
  // collapse and expand.
  const buildGroupedTableSchema = (
    rowGroups: NonNullable<ObjectGridDataTableSchema['rowGroups']>,
  ): ObjectGridDataTableSchema => ({
    ...dataTableSchema,
    caption: undefined,
    data: rowGroups.flatMap((group) => group.rows),
    rowGroups,
    // A grouped grid draws no summary row (its summaries are withheld).
    summaryRow: undefined,
    // The grouped scroller floats the selection bar (see grouped `gridContent`).
    floatingBar: undefined,
    // Pages are the grid's: whole groups (`groupedPager`), and on a
    // server-grouped grid each open group's own rows (its band footer).
    pagination: false,
    manualPagination: false,
    searchable: false,
    // The grouped scroller frames the table.
    borderless: true,
    // The table overflows into the grouped scroller (see grouped
    // `gridContent`), which holds both scrollbars and the sticky header.
    disableInnerScroll: true,
    // Frozen columns rely on per-table sticky offsets that don't compose with
    // the shared scroll container; disable them in grouped mode.
    frozenColumns: 0,
    // No cast: `dataTableSchema` is typed, so `.columns` is `TableColumn[]`
    // (the `as any[]` existed only because the surrounding value was `any`, #6459).
    columns: dataTableSchema.columns.map((c) => ({
      ...c,
      width: groupedColumnWidths[c.accessorKey] ?? c.width,
    })),
  });

  // Build record detail title.
  //
  // Keyed, not string-built (objectui#3426). This value is handed to
  // `NavigationOverlay`'s `title` prop, which means the overlay's own
  // `detail.recordDetail` default never applies here — whatever this computes
  // IS the visible heading of the drawer. Interpolating
  // the label through `detail.recordDetailWithLabel` instead of splicing it
  // into an English template lets each pack choose its own word order; the
  // no-label branch reuses the overlay's own key rather than a twin.
  //
  // English output is unchanged in all three branches (`Contacts Detail` /
  // `Contacts Detail` / `Record Detail`), including with no `I18nProvider`
  // mounted — `createSafeTranslation`'s fallback interpolates `{{label}}` from
  // `GRID_DEFAULT_TRANSLATIONS`.
  //
  // ⚠️ The label is RESOLVED before it reaches `t()` (objectui#9092). This is an
  // UNTYPED sink: `t`'s options are `Record<string, unknown>`, so when
  // `ObjectGridSchema.label` was restored to `string | I18nLabel` the compiler
  // named the two `string`-typed reads above and said nothing about this one.
  // Unresolved, an inline locale map interpolates as `[object Object]` on BOTH
  // paths — i18next substitutes the raw value, and the provider-less
  // `interpolateFallback` runs it through `String(v)` — and this value IS the
  // overlay's visible heading (`NavigationOverlay title=`, below), so the
  // failure is user-facing rather than diagnostic.
  //
  // The fallthrough is deliberate: `resolveI18nLabel` answers `undefined` for an
  // entry-less map and `''` for an empty entry, and both are falsy, so a label
  // that resolves to nothing lands on the `objectName` branch exactly as a
  // missing label always did. Testing `schema.label` itself could not do that —
  // every object is truthy, so an entry-less map used to take the label branch.
  const resolvedDetailLabel = resolveInlineI18nLabel(schema.label, displayLocale);
  const detailTitle = resolvedDetailLabel
    ? t('detail.recordDetailWithLabel', { label: resolvedDetailLabel })
    : schema.objectName
      ? t('detail.recordDetailWithLabel', {
          label: schema.objectName.charAt(0).toUpperCase() + schema.objectName.slice(1),
        })
      : t('detail.recordDetail');

  /**
   * The shell-side props both of this component's `NavigationOverlay` call
   * sites share (objectui#9299). Spelled once so the two cannot drift. (A
   * `popoverAnchorRef` used to ride here too, and a third, `split` call site
   * shared the set: both went with the retired `popover` and `split` modes,
   * objectstack#26677.)
   *
   * - `storageKey` / `legacyStorageKey` (item 4): one drag-resize
   *   implementation, one key per object across every view type, and a width
   *   persisted under the retired `objectui.drawerWidth.OBJECT` carries over.
   * - `width`: an unauthored width lands on the ruled default (objectui#6584)
   *   rather than on the shell's own `42rem` floor.
   */
  const recordOverlayShellProps = {
    storageKey: schema.objectName ? recordOverlayWidthStorageKey(schema.objectName) : undefined,
    legacyStorageKey: schema.objectName ? legacyRecordDrawerWidthKey(schema.objectName) : undefined,
    width: navigation.width ?? RECORD_OVERLAY_DEFAULT_WIDTH,
  };

  // Form-based record detail renderer (replaces simple key-value dump).
  // Hoisted above the mobile card-view's early return (below) so both the
  // card view's detail overlay and the desktop table's detail overlay share
  // this same type-aware renderer instead of the card view falling back to
  // a raw `String(value)` dump (which showed "[object Object]" for lookups).
  const renderRecordDetail = (record: any) => {
    // ⭐ objectui#9299 — ONE payload on every view type.
    //
    // `ObjectGrid` already honoured every overlay `navigation.mode` through
    // `NavigationOverlay`, but it drew its OWN read-only key/value panel inside
    // them while the gantt/kanban/calendar drew the rich
    // `InlineEditProvider` -> `DetailView` -> `InlineEditSaveBar` payload. The
    // card measured that as "nobody gets both": the renderers that honoured the
    // mode drew the poorer body. The ruling closes it in one direction — one
    // payload everywhere.
    //
    // ⚠️ READ-ONLY here, and deliberately so: capability is handler presence,
    // and this renderer has no per-field write path to hand the panel. What
    // changes is the FIDELITY of the reading (declared labels, typed widgets,
    // honoured `hidden`, the object's own field order), not the ability to edit.
    // ⚠️ DECLARED-FIELDS GATE, measured rather than assumed. The shared payload
    // renders the object's DECLARED fields: `RecordDetailPanel` derives widgets
    // from `objectSchema.fields[name].type`. The panel below renders the same
    // values by INFERRING from them — a date-shaped string on a `*_date` key,
    // a number on an `amount`-ish key — which is what objectui#4541 (locale-
    // aware date fallback), objectui#8491 (the localized `Empty` placeholder)
    // and objectui#8920 (the `format` hint) put here. A grid with no object
    // schema — inline `value` rows, or a DataSource with no `getObjectSchema`
    // — has NOTHING declared, so handing it to the shared payload renders raw
    // ISO strings where a localized date used to be. Measured on this branch:
    // `recordDetailDateLocale` read back `close_date2024-03-15` in a zh
    // session. So the shared payload takes every grid that HAS declared
    // fields — every console surface — and the inference reading stands where
    // there is nothing to declare. ⛔ Not a preference: it is which of the two
    // can render the value at all.
    const panelRecordId = rowRecordId(record);
    const hasDeclaredFields = !!objectSchema?.fields
      && Object.keys(objectSchema.fields as Record<string, unknown>).length > 0;
    if (schema.objectName && panelRecordId != null && hasDeclaredFields) {
      return (
        <div className="px-6 pt-6 pb-6" data-testid="record-detail-panel">
          {/*
            objectui#9722: `dataSource` is passed straight through — no cast.
            This hand-off carried an `as any` too; measured on this branch, it
            was paying for NOTHING (both sides declare `DataSource | undefined`
            from `@object-ui/types`), so removing it restores a real check at
            zero cost. The `objectSchema` cast below is a different question
            and is deliberately left alone.
          */}
          <RecordDetailPanel
            record={record}
            objectName={schema.objectName}
            recordId={panelRecordId}
            dataSource={dataSource}
            objectSchema={objectSchema as any}
            onClose={navigation.close}
          />
        </div>
      );
    }
    // No addressable record behind this row — a grid over inline `value` rows
    // with no object name. The payload needs an object and an id to render
    // field widgets against, so the plain reading of what the row carries is
    // the honest answer; inventing an id would not be.
    const entries = Object.entries(record);
    // Honor `hidden: true` on the schema field def — internal/system fields
    // (e.g. database_url, environment_id, is_system) shouldn't leak into the
    // grid's record-detail drawer just because they're in the record payload.
    const isHidden = (key: string) => objectFields?.[key]?.hidden === true;
    // Split business fields from framework-managed system/audit/ownership
    // columns via the shared classifier (branches on `field.system`), so the
    // injected `owner_id` and friends land in the muted meta section rather than
    // the business body — consistent with the grid's default-column derivation.
    const isSystem = (key: string) => isSystemManagedField(key, objectFields?.[key]);
    const regularFields = entries.filter(([key]) => !isSystem(key) && !isHidden(key));
    const metaFields = entries.filter(([key]) => isSystem(key) && key !== '_id' && key !== 'id' && !isHidden(key));

    const formatFieldLabel = (key: string): string =>
      key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');

    const renderFieldValue = (key: string, value: any): React.ReactNode => {
      if (value == null || value === '') {
        return <EmptyValue className="text-sm italic" glyph={t('grid.empty')} />;
      }

      // objectui#10657 — while the object's field types are unknown (the
      // schema read is in flight, or it failed) no value here can be typed,
      // and any of them could be a `password` / `secret` field: each is drawn
      // WITHHELD, as the mask, like the grid's own untyped cells, never as the
      // inferred text below.
      if (objectTypesPending) return <MaskedCellRenderer value={value} />;

      // Use objectSchema field type for type-aware rendering
      const fieldDef = objectFields?.[key];
      // Through the shared resolve, so the panel honours a `format` hint the
      // same way the row above it does (objectui#8920). `rendererType` is null
      // exactly when the key has no declared type, which is the guard this
      // used to spell as `if (fieldDef?.type)`. The old inner
      // `if (CellRenderer)` was DEAD — `getCellRenderer` ends in
      // `standardMap[key] || TextCellRenderer` and never returns anything
      // falsy — and `GridCellRendering.Renderer` states that totality in the
      // type, so the dead branch goes with it.
      const { rendererType, Renderer } = resolveGridCellRendering(fieldDef);
      if (rendererType) {
        return <Renderer value={value} field={fieldDef} dependentValues={record} />;
      }

      // Fallback: infer from value and key name
      if (typeof value === 'boolean') {
        return <Badge variant={value ? 'default' : 'outline'}>{value ? t('grid.yes') : t('grid.no')}</Badge>;
      }
      // Detect date-like values. The tag comes from `useDisplayLocale()` like
      // every other date channel: passing no options at all handed `Intl` an
      // `undefined` tag, i.e. the MACHINE's locale, which is neither of the
      // repo's two locale channels — so this cell rendered `Mar 15, 2024` on a
      // zh console while its neighbours rendered `2024年3月15日` (objectui#4541).
      if (typeof value === 'string' && !isNaN(Date.parse(value)) && (key.includes('date') || key.includes('_at') || key.includes('time'))) {
        return <span className="text-sm tabular-nums">{formatDate(value, undefined, { locale: displayLocale })}</span>;
      }
      // Detect currency-like fields by name
      const currencyFields = ['amount', 'price', 'total', 'revenue', 'cost', 'value', 'budget', 'salary'];
      // The currency sibling of the date branch above takes the SAME tag.
      // objectui#4541 threaded it into the date branch and left this one, and
      // `formatCurrency` reads an omitted tag as "follow the runtime", i.e. the
      // MACHINE's locale — invisible to a source scan, since the call merely
      // omits the argument (objectui#9909).
      if (typeof value === 'number' && currencyFields.some(f => key.toLowerCase().includes(f))) {
        return <span className="text-sm tabular-nums font-medium">{formatCurrency(value, tenantCurrency, displayLocale)}</span>;
      }
      // No field-type match (e.g. a computed/untyped key): never dump a raw
      // object as a React child — extract a display name/id instead.
      return <span className="text-sm break-words">{String(coerceToSafeValue(value) ?? '')}</span>;
    };

    return (
      <div className="space-y-4" data-testid="record-detail-panel">
        {/* Regular fields in form-like layout */}
        <div className="rounded-lg border bg-card">
          <div className="divide-y">
            {regularFields.map(([key, value]) => (
              <div key={key} className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-4 px-4 py-3">
                <span className="text-xs font-medium text-muted-foreground sm:w-1/3 sm:text-end sm:pt-0.5 uppercase tracking-wide shrink-0">
                  {formatFieldLabel(key)}
                </span>
                <div className="flex-1 min-w-0">
                  {renderFieldValue(key, value)}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* System/meta fields */}
        {metaFields.length > 0 && (
          <div className="rounded-lg border bg-muted/30">
            <div className="px-4 py-2 border-b">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('grid.systemFields')}</span>
            </div>
            <div className="divide-y divide-border/50">
              {metaFields.map(([key, value]) => (
                <div key={key} className="flex items-center gap-4 px-4 py-2">
                  <span className="text-xs text-muted-foreground w-1/3 text-end shrink-0">
                    {formatFieldLabel(key)}
                  </span>
                  <span className="text-xs text-muted-foreground flex-1 min-w-0 break-words">
                    {/* Withheld while the field types are unknown (objectui#10657). */}
                    {objectTypesPending ? <MaskedCellRenderer value={value} /> : String(coerceToSafeValue(value) ?? '')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  // objectui#11068 — `description`: one line of help text above the grid, in
  // the treatment `ListView` gives a view's description (`view-description`),
  // so the two surfaces draw the same key the same way. Resolved like `label`:
  // a locale map against the display locale. Guarded on the RESOLVED text, so a
  // map with no usable entry draws no empty strip. Drawn by every branch that
  // draws rows — the card view, the split pane and the table.
  const resolvedDescription = resolveInlineI18nLabel(schema.description, displayLocale);
  const gridDescription = resolvedDescription ? (
    <p className="px-3 sm:px-4 pt-1.5 text-xs text-muted-foreground" data-testid="object-grid-description">
      {resolvedDescription}
    </p>
  ) : null;

  // Mobile card-view: below the 768px app breakpoint (matches useIsMobile /
  // Tailwind md: / the responsive page+grid layout), render stacked cards
  // instead of a side-scrolling wide table.
  //
  // objectstack#26896 — one renderer draws a record's card for both card
  // views: the plain list below, and a grouped list on a phone (the grouped
  // `gridContent`), which draws each group's band followed by its rows as
  // these same cards rather than keeping the desktop table.
  const buildMobileCardRenderer = () => {
    // objectstack#40579 — the card draws a host's cells as the table does, so
    // a metadata list's label cells read the same on a phone.
    const displayColumns = withHostCells(generateColumns().filter((c) => c.accessorKey !== '_actions'));

    // Build a lookup of column metadata for smart rendering
    const colMap = new Map<string, ObjectGridColumnDraft>();
    displayColumns.forEach((col) => colMap.set(col.accessorKey, col));

    // [objectui#13150] The card is titled by the object's DECLARED name field,
    // read through `declaredNameField` (the resolver's single spelling of the
    // pointer, the one the bulk confirm step names records by), never by
    // whichever column a view happens to show first: a view leading with
    // Owner titled every card with the owner's name and pushed the record's
    // own name down into a body row. Where the name field is a shown column,
    // that column is the title. Where it is not, the title reads the row's
    // value of it: both fetches that feed this grid ask for the declared name
    // field whether or not a column shows it (`getSelectFields` here,
    // objectui#13107; `ListView`'s harvest, objectui#13116), and a value the
    // row lacks (the viewer may not read it) draws the card's empty title,
    // never another field's value. Only an object that names its records by no
    // field of their own (none declared, or `id`, objectstack#43428:
    // `phoneCardNameFieldKey`) is titled by its first shown column, an `id`
    // column counting last.
    const nameFieldKey = phoneCardNameFieldKey(objectSchema);
    // A related column's value stands on the related record, under a name the
    // object does not declare: the card reads it through the column, and its
    // type through the related field's own definition.
    const cardValueOf = (col: ObjectGridColumnDraft, row: any): unknown =>
      (col.cellValue ? col.cellValue(row) : row[col.accessorKey]);
    const cardRefused = (col: ObjectGridColumnDraft, row: any): boolean => {
      const face = col.cellValue ? relatedColumn(col.accessorKey) : null;
      return face !== null && relatedRecordRefused(row, face);
    };
    const cardFieldDefs: Record<string, any> = { ...objectFields };
    for (const col of displayColumns) {
      const face = col.cellValue ? relatedColumn(col.accessorKey) : null;
      if (face?.declared) cardFieldDefs[col.accessorKey] = face.def;
    }
    // objectstack#40193 — a host's `cardTitleField` titles the card instead.
    const hostTitleKey = phoneCardHostTitleKey(hostCardTitleField, colMap, objectFields);
    const firstColumnTitles = hostTitleKey === undefined && nameFieldKey === undefined;
    const cardColumns = firstColumnTitles ? phoneCardIdColumnLast(displayColumns) : displayColumns;
    const titleCol = hostTitleKey !== undefined
      ? colMap.get(hostTitleKey)
      : nameFieldKey !== undefined ? colMap.get(nameFieldKey) : cardColumns[0];
    const titleKey = hostTitleKey ?? titleCol?.accessorKey ?? nameFieldKey;
    // objectstack#40742 — a title field that stores a pointer (a reference, a
    // `referenceVia` pair, a `widget` face such as `recipient-picker`) is drawn
    // through the field's own face, as the table's cell names it, never as the
    // stored id. The face is the synthesized grid's draft: the field's renderer
    // with no record link around it, since the card itself opens the record.
    // A first shown column titles the card through its field's face too, so a
    // date, an option or a number reads as its table cell does, not as stored.
    // A cell with a link or a button of its own gives them up in the title
    // (`phoneCardUnlinkedTitle`), so a tap there always opens the record.
    const titleFace = titleKey !== undefined && (firstColumnTitles || phoneCardTitleDrawsFace(objectFields?.[titleKey]))
      ? synthesizeFieldColumn(titleKey)
      : null;
    // The body never repeats the title: it is every shown column but the one
    // that titles the card, so a first column the name field displaced (the
    // Owner above) reads as an ordinary body row.
    const bodyColumns = cardColumns.filter((c) => c !== titleCol);
    // objectstack#37010 — a name field that is a FORMULA titles the card with
    // the fields it reads (`case_number - subject`), and a view shows those
    // parts as columns of their own, usually its leading ones, since a table
    // has no use for the concatenation. So the subtitle also skips every
    // shown column whose field the formula reads: it never repeats the
    // title's parts and takes the next shown columns instead. The reads are
    // the formula's `record.<field>` references as `collectPredicateFieldRefs`
    // names them, the reader this grid's projection names a CEL expression's
    // reads with; a read through a lookup (`record.account.name`) names the
    // lookup, so the lookup's column is skipped too. A name field that is not
    // a formula reads nothing here.
    const nameFieldDef = nameFieldKey !== undefined && hostTitleKey === undefined ? objectFields?.[nameFieldKey] : undefined;
    const titleReads = new Set<string>(
      nameFieldDef?.type === 'formula' ? collectPredicateFieldRefs([nameFieldDef.expression]) : [],
    );

    // objectui#10583 — a MASKED column (the rule that stamps `TableColumn.masked`)
    // is drawn only through its own `cell`, which draws the mask. The branches
    // below pick amount / stage / date / percent by the field's NAME and print
    // the raw value, so a masked column is never classified; it lands in the
    // `col.cell` branch, and the title row routes it through `cell` as well.
    // A WITHHELD column (objectui#10657: the object's field types are still
    // unknown, and the column has no type of its own) is handled the same way:
    // its `cell` draws the mask.
    // objectstack#37891, objectstack#45792 — the card's BODY. A list that
    // declares its columns is read from them, in the order its table draws
    // them (`phoneCardListColumns`), so each list of one object draws the card
    // it is about. A list that declares none follows the object's
    // `highlightFields` (ADR-0085's "which fields matter most", in priority
    // order), whether or not the table shows each field as a column. There a
    // shown column is drawn through its own draft; a field no column shows is
    // drawn through the draft the synthesized grid would give it
    // (`synthesizeFieldColumn`: the field's renderer, its translated label, and
    // field-level security, so a field the viewer may not read is left out).
    // The fetches that feed this grid ask for those fields beside the name
    // field. An object that declares none keeps the shown columns' order.
    // objectstack#38895 — a host's `cardFields` (a related list: the list its
    // relationship declares, minus the key back to the page's record) stands
    // in for both and is read the same way.
    const declaredCardFields: unknown = hostCardFields ?? (objectSchema as any)?.highlightFields;
    const highlightNames = Array.isArray(declaredCardFields)
      ? [...new Set((declaredCardFields as unknown[])
          .filter((n): n is string => typeof n === 'string' && !!objectFields?.[n]))]
      : [];
    const followsHighlights = highlightNames.length > 0;
    const cardColMap = new Map(colMap);
    const cardBodyOf = (shownColumns: readonly ObjectGridColumnDraft[], titledBy: string | undefined): readonly ObjectGridColumnDraft[] => {
      const listed = followsHighlights && hostCardFields === undefined
        ? phoneCardListColumns(schema, shownColumns, columnState.order)
        : undefined;
      if (listed || !followsHighlights) return listed ?? shownColumns;
      return highlightNames
        .filter((n) => n !== titledBy)
        .map((n) => {
          const shown = colMap.get(n);
          if (shown) return shown;
          const drafted = synthesizeFieldColumn(n);
          if (drafted) cardColMap.set(n, drafted);
          return drafted;
        })
        .filter((c): c is ObjectGridColumnDraft => c !== null && c !== undefined);
    };
    const cardBodyColumns = cardBodyOf(bodyColumns, titleKey);

    const isMaskedCardColumn = (key: string) => cardColMap.get(key)?.masked === true
      || isMaskedGridColumn(cardColMap.get(key)?.type, objectFields?.[key]?.type, objectTypesPending);

    // objectstack#28484 — a phone's card row is the board's list row: the
    // title, ONE subtitle line and ONE status chip at the right, with no
    // per-column label lines. The chip is the object's status field, named by
    // `detectStatusField` (the resolver the record path and the kanban lanes
    // read), when a column shows it, drawn through that column's own cell as
    // the desktop row draws it. The subtitle joins the first two other shown
    // columns' display values, each through its own cell, and skips a masked
    // or empty value rather than drawing it, and a column the title's formula
    // reads (`titleReads` above).
    const statusKey = detectStatusField(objectSchema);
    const statusCol = statusKey !== null ? bodyColumns.find((c) => c.accessorKey === statusKey) : undefined;
    // objectstack#34615 — the card's AMOUNT is the first shown body column whose
    // value draws as money (the column draft's resolved type, so a view that
    // presents the field as another type keeps it a plain value). It never
    // shares the subtitle's width: it gets a line of its own under the
    // subtitle, drawn whole at the right edge, and the status chip moves to
    // that line's left so the two never compete for one row. A masked amount
    // is not promoted; it stays a subtitle candidate, which skips it.
    //
    // objectstack#37890 — money is a `currency` column, and also a `formula`
    // or `summary` column whose cell draws a number as currency: a formula
    // declaring `returnType: 'currency'` (an order line's total) or a summary
    // declaring its currency. That is asked of `resolveFormulaValueType`, the
    // rule the formula cell draws by, so the slot and the cell cannot disagree.
    // The slot is chosen once for the whole list (every card keeps one shape),
    // so the rule is asked how the column draws a NUMBER, not how one row's
    // value happens to draw: only a numeric value is an amount.
    const drawsAsMoney = (c: ObjectGridColumnDraft): boolean => {
      if (c.type === 'currency') return true;
      if (c.type !== 'formula' && c.type !== 'summary') return false;
      const def = cardFieldDefs[c.accessorKey];
      return def?.type === c.type && resolveFormulaValueType(def, 0) === 'currency';
    };
    // objectstack#37891 — read from the card body above: with `highlightFields`
    // the amount is the first of them that draws as money (an order line
    // declaring `['total_price', 'quantity', 'unit_price', 'discount']` shows
    // its total, not the unit price its table happens to show first), and the
    // subtitle takes the next three, in that order, each number, currency and
    // percent part under its field label, so `2 · 10` reads as quantities.
    //
    // A related column is never the amount: the slot carries no visible label,
    // so a customer's yearly revenue there would read as this record's own
    // amount. It stays a subtitle part, under its label.
    const amountCol = cardBodyColumns.find(
      (c) => c.accessorKey !== statusKey && !c.cellValue && drawsAsMoney(c) && !isMaskedCardColumn(c.accessorKey),
    );
    // objectstack#41200 — a host that asks for every field (`cardShowsEveryField`)
    // gets the whole body, uncut.
    const subtitleCandidates = cardBodyColumns
      .filter((c) => c.accessorKey !== statusKey && c !== amountCol && !titleReads.has(c.accessorKey));
    // objectstack#46178 — a card titled by the record it leads to shows its own
    // title nowhere, so the column that would have titled it, or that its
    // title's formula reads, joins the line below.
    const leadCandidates = rowRecordLink
      ? cardBodyOf(cardColumns, undefined).filter((c) => (c.accessorKey !== statusKey || c === titleCol) && c.accessorKey !== amountCol?.accessorKey)
      : [];
    const subtitleColumnsOf = (titledBy: string | undefined) => {
      const rest = titledBy === undefined ? subtitleCandidates : leadCandidates.filter((c) => c.accessorKey !== titledBy);
      return cardShowsEveryField ? rest : rest.slice(0, followsHighlights ? 3 : 2);
    };
    const cardColumnLabel = (c: ObjectGridColumnDraft): string | undefined =>
      typeof c.header === 'string' && c.header !== '' ? c.header : undefined;
    const labelsSubtitlePart = (c: ObjectGridColumnDraft): boolean => {
      // objectstack#48104 — on every card: a date alone does not say which one it is.
      if (phoneCardPartIsDate(c, cardFieldDefs)) return true;
      if (!followsHighlights && !c.cellValue) return false;
      if (c.type === 'number' || c.type === 'currency' || c.type === 'percent') return true;
      if (c.type !== 'formula' && c.type !== 'summary') return false;
      const def = cardFieldDefs[c.accessorKey];
      if (def?.type !== c.type) return false;
      const valueType = resolveFormulaValueType(def, 0);
      return valueType === 'number' || valueType === 'currency' || valueType === 'percent';
    };
    const subtitlePartLabel = (c: ObjectGridColumnDraft): string | undefined => {
      if (!labelsSubtitlePart(c)) return undefined;
      return cardColumnLabel(c);
    };
    const isEmptyCardValue = (value: unknown) => value == null || value === '';
    // objectstack#43428 — a checkbox names itself by its table header, which a
    // card has none of. A cell the host draws is the host's whole face.
    const cardBooleanLabel = (c: ObjectGridColumnDraft): string | undefined =>
      phoneCardPartIsBoolean(c) && !hostCellOf(c.accessorKey) ? cardColumnLabel(c) : undefined;
    // A related record the reader was not handed is said, not left out. Nor is
    // a `null` whose field has a word for it (`nullLabel`, objectstack#45528).
    const isEmptyCardColumn = (col: ObjectGridColumnDraft, row: any) => {
      const value = cardValueOf(col, row);
      return isEmptyCardValue(value)
        && nullLabelOf(value, cardFieldDefs[col.accessorKey]) === undefined
        && !cardRefused(col, row);
    };
    const cardCell = (col: ObjectGridColumnDraft, row: any): React.ReactNode => {
      const value = cardValueOf(col, row);
      return col.cell ? col.cell(value, row) : String(coerceToSafeValue(value) ?? '');
    };

    const selectedKeys = new Set(selectedRows.map(cardRowKey));
    const cardsSelectable = rowsSelectable && !singleSelection;
    const cancelLongPress = () => {
      const press = longPress.current;
      if (press.timer) {
        clearTimeout(press.timer);
        press.timer = null;
      }
    };

    return (row: any, idx: number) => {
      const cardSelected = cardSelecting && selectedKeys.has(cardRowKey(row));
      // objectstack#44867 — the row rules' look, on the plain and the grouped
      // cards alike.
      const tint = phoneCardTint(rowTintClassOf(row), getRowStyle(row), cardSelected);
      // objectstack#39024 — a card that follows highlightFields keeps an empty
      // value as a slot (a grey dash in its wide column), so stacked cards
      // keep one column count.
      const lead = rowRecordLink?.(row) ?? null;
      const subtitle = subtitleColumnsOf(lead?.field).filter(
        (col) => !isMaskedCardColumn(col.accessorKey) && (followsHighlights || !isEmptyCardColumn(col, row)),
      );
      const showStatus = statusCol !== undefined && !isEmptyCardColumn(statusCol, row);
      const showAmount = amountCol !== undefined && !isEmptyCardColumn(amountCol, row);
      // With an amount column every card of the list draws the status on the
      // amount line, an empty amount included, so the cards keep one shape.
      const statusOnAmountLine = amountCol !== undefined;
      const statusChip = (className: string) => statusCol !== undefined && (
        <div data-testid="grid-card-status" className={className}>
          {cardCell(statusCol, row)}
        </div>
      );

      return (
        <div
          key={row.id || row._id || idx}
          data-testid="grid-mobile-card"
          data-selected={cardSelected || undefined}
          // A control (objectui#13461): a button cannot hold the card's cells,
          // so the card takes the role, the focus and Enter / Space itself.
          // While selecting it is a toggle (`aria-pressed`).
          role="button"
          tabIndex={0}
          aria-pressed={cardSelecting ? cardSelected : undefined}
          // A row the host says opens nothing (`rowOpensRecord: false`) draws
          // no pointer and no hover wash on its card either (objectstack#33548).
          // objectstack#41267 — a card that follows highlightFields spreads
          // its figures by the CARD's width (`@container` here), which every
          // card of the list shares: never by the box beside the row's own
          // status chip and actions, so one list draws one layout.
          className={cn(
            'flex min-w-0 items-center gap-3 rounded-lg border bg-card px-3 py-2 transition-colors touch-manipulation select-none',
            followsHighlights && '@container',
            // The copy button a phone or email cell shows on hover: a finger
            // never sees it, yet it takes room and the tap (objectstack#39768).
            // A card drawn on a wide screen has none either: a card is one target.
            '[&_[data-cell-copy]]:hidden',
            (rowOpensRecord !== false || cardSelecting) && 'cursor-pointer hover:bg-accent/50',
            tint.className,
            cardSelected && 'border-primary bg-primary/5',
            cardSelected && tint.style && 'ring-1 ring-primary',
          )}
          style={tint.style}
          // objectstack#36044 — while a selection is open the card owns every tap
          // inside it: a tap on a link, a referenced record's chip, an image or
          // a button the card draws ticks or unticks the card and opens nothing,
          // as phone apps do in selection mode. The cells stop their own clicks
          // from reaching the card, so the card takes them first, in the capture
          // phase. The row's 「⋮」 opens on pointer-down, which the card cancels
          // first. The click that ends the long press that started the selection
          // is swallowed here too, whatever it landed on. A node a portal draws
          // (an open menu) is not the card's.
          onPointerDownCapture={(event) => {
            if (!cardSelecting || event.target === event.currentTarget) return;
            if (!event.currentTarget.contains(event.target as Node)) return;
            event.preventDefault();
          }}
          onClickCapture={(event) => {
            const press = longPress.current;
            if (!cardSelecting && !press.fired) return;
            if (!event.currentTarget.contains(event.target as Node)) return;
            event.preventDefault();
            event.stopPropagation();
            if (press.fired) {
              press.fired = false;
              return;
            }
            toggleCardRow(row);
          }}
          // objectstack#36315 — a key is a tap too: the 「⋮」 opens on keydown
          // (Enter, Space, ArrowDown), so while selecting the card keeps those
          // keys from the controls inside it. Enter and Space still make the
          // browser's click, which the capture above turns into a tick.
          onKeyDownCapture={(event) => {
            if (!cardSelecting || event.target === event.currentTarget) return;
            if (!event.currentTarget.contains(event.target as Node)) return;
            if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') event.stopPropagation();
          }}
          onPointerDown={(event) => {
            const press = longPress.current;
            // A fresh press never inherits the last one's flag: a long press
            // the browser ended with no click (a finger that slid off, Android
            // after its context menu) would otherwise swallow this tap.
            press.fired = false;
            if (!cardsSelectable || cardSelecting) return;
            press.x = event.clientX;
            press.y = event.clientY;
            if (press.timer) clearTimeout(press.timer);
            press.timer = setTimeout(() => {
              press.timer = null;
              press.fired = true;
              startCardSelection(row);
            }, 500);
          }}
          onPointerMove={(event) => {
            const press = longPress.current;
            if (press.timer && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
              clearTimeout(press.timer);
              press.timer = null;
            }
          }}
          onPointerUp={cancelLongPress}
          onPointerCancel={cancelLongPress}
          onPointerLeave={cancelLongPress}
          // A phone's long press also asks for the browser's own menu.
          onContextMenu={(event) => {
            if (cardsSelectable) event.preventDefault();
          }}
          onClick={() => {
            if (longPress.current.fired) {
              longPress.current.fired = false;
              return;
            }
            if (cardSelecting) toggleCardRow(row);
            else openRow(row);
          }}
          onKeyDown={(event) => {
            // Only the card's own key: a link or button inside keeps its own.
            if (event.target !== event.currentTarget) return;
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            if (cardSelecting) toggleCardRow(row);
            else openRow(row);
          }}
        >
          {cardSelecting && (
            <span
              aria-hidden="true"
              data-testid="grid-card-check"
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2',
                cardSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40',
              )}
            >
              {cardSelected && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
          )}
          <div className="min-w-0 flex-1">
            {titleKey !== undefined || lead ? (
              <div data-testid="grid-card-title" className="truncate text-sm font-semibold">
                {lead
                  // objectstack#46178 — the card opens this record, so it is titled by it.
                  ? lead.label
                  : titleKey === undefined ? null : titleCol && hostCellOf(titleKey)
                  // objectstack#40579 — a title column the host draws is drawn
                  // through the host's cell, as its table cell is.
                  ? titleCol.cell?.(row[titleKey], row)
                  : isMaskedCardColumn(titleKey)
                  ? (titleCol
                      ? titleCol.cell?.(row[titleKey], row)
                      // A masked name field no column shows has no `cell`
                      // to draw its mask, so the mask is drawn here.
                      : <MaskedCellRenderer value={row[titleKey]} />)
                  : titleFace?.cell && !(firstColumnTitles && isEmptyCardColumn(titleFace, row))
                  ? (
                    <PhoneCardTitleFace label={firstColumnTitles ? cardBooleanLabel(titleFace) : undefined}>
                      {(firstColumnTitles
                        ? phoneCardUnlinkedTitle(objectFields?.[titleKey], row[titleKey])
                          ?? (cardRefused(titleFace, row) ? undefined : phoneCardPercentPart(titleFace, cardValueOf(titleFace, row), cardFieldDefs)?.value)
                        : undefined)
                        ?? titleFace.cell(row[titleKey], row)}
                    </PhoneCardTitleFace>
                  )
                  : (coerceToSafeValue(row[titleKey]) ?? '—')}
                {/* objectui#13330 — the host's node beside the title. */}
                {rowAdornment ? <span className="ms-1.5 inline-flex align-middle">{rowAdornment(row)}</span> : null}
              </div>
            ) : null}
            {/* objectstack#40193 — the parts wrap; a number is never cut.
                objectstack#39024 — a percent part is plain text, and a card
                that follows highlightFields spreads into columns when wide. */}
            <PhoneCardFigures
              spread={followsHighlights}
              subtitle={(
                <PhoneCardSubtitle
                  spread={followsHighlights}
                  emptyLabel={t('grid.empty')}
                  parts={subtitle.map((col) => {
                    const empty = isEmptyCardColumn(col, row);
                    const percent = empty || cardRefused(col, row) ? undefined : phoneCardPercentPart(col, cardValueOf(col, row), cardFieldDefs);
                    const booleanLabel = cardBooleanLabel(col);
                    const label = booleanLabel ?? subtitlePartLabel(col);
                    return {
                      key: col.accessorKey,
                      label,
                      // The wide column's label for a part the narrow line
                      // leaves unlabelled (text, select, lookup).
                      columnLabel: followsHighlights && label === undefined ? cardColumnLabel(col) : undefined,
                      value: empty ? null : percent ? percent.value : cardCell(col, row),
                      numeric: phoneCardPartIsNumeric(col, cardFieldDefs) && !cardRefused(col, row),
                      boolean: booleanLabel !== undefined,
                      date: phoneCardPartIsDate(col, cardFieldDefs) && !cardRefused(col, row),
                      zero: percent?.zero,
                      empty: empty || undefined,
                    };
                  })}
                />
              )}
              status={statusOnAmountLine && showStatus ? statusChip('min-w-0 truncate text-xs') : undefined}
              amount={statusOnAmountLine && showAmount ? cardCell(amountCol, row) : undefined}
              amountLabel={typeof amountCol?.header === 'string' && amountCol.header !== '' ? amountCol.header : undefined}
              amountIsWord={amountCol !== undefined && nullLabelOf(cardValueOf(amountCol, row), cardFieldDefs[amountCol.accessorKey]) !== undefined}
              amountSlot={amountCol !== undefined}
              emptyLabel={t('grid.empty')}
            />
          </div>
          {showStatus && !statusOnAmountLine && statusChip('max-w-[45%] shrink-0 truncate text-xs')}
          {/* objectstack#29150 — the row's actions, the desktop row's own
              resolver and handlers in one 44 px "⋮" (inline budget 0, as the
              row context menu reads it). The menu stops its own clicks, so a
              tap on the card still opens the record; `-my-2` keeps the 44 px
              target from growing the card. */}
          {rowOffersAction(row) && (
            <div data-testid="grid-card-actions" className="-my-2 shrink-0">
              <RowActionMenu {...rowActionMenuProps(row)} maxInlineActions={0} />
            </div>
          )}
        </div>
      );
    };
  };

  // Rendered BulkActionDialog (shared across every layout of the loaded grid).
  //
  // objectstack#44583 — the card layout and the last return each draw it as a
  // keyed sibling of the layout, inside a top-level fragment, so React keeps
  // the one dialog (its step, its values, its result) when a run empties the
  // list or a phone is turned and the layout under it changes. The first-load
  // face and the load error above draw no dialog and give way while one is open.
  //
  // ⭐ objectui#9722: `dataSource` reaches this hand-off through a `!`, and
  // that non-null assertion is ALL that is erased here. It used to be an
  // `as any`, and measured on this branch that cast was paying for two
  // separate things at once: the optional-vs-required arm (this grid declares
  // `dataSource?: DataSource`, the dialog demands one) AND the structural
  // assignability of the four data-source members — which did not hold,
  // because the executor's face still spelled the pre-objectui#9511
  // `ReadonlyArray<string | number>` for the two bulk doors. Deriving those
  // two doors from `DataSource` (see `BulkExecutorOptions`) makes the second
  // one hold for real, so only the first still needs erasing, and any future
  // drift of that face reddens HERE instead of passing silently.
  //
  // ⚠️ The `!` is not an idle tidy-up of the same lie: it preserves exactly
  // today's runtime behaviour (a grid with no `dataSource` still hands the
  // dialog `undefined`), and it is the one arm a type cannot check for us.
  const bulkDialog = (
    <BulkActionDialog
      key="bulk-action-dialog"
      def={activeBulkDef}
      rows={activeBulkRows}
      skippedCount={activeBulkSkipped}
      notOwnedCount={activeBulkNotOwned}
      open={!!activeBulkDef}
      onClose={handleBulkDialogClose}
      dataSource={dataSource!}
      resource={schema.objectName ?? ''}
      objectDef={objectSchema}
      objectFields={objectSchema?.fields}
      runAction={runBulkActionRecord}
      runAggregate={runBulkActionAggregate}
    />
  );

  // objectstack#44673 — the host's panel stands in the grid's place.
  if (bulkDialogHost?.dialogOnly) return <>{bulkDialog}</>;

  // A phone draws its own cards.
  const cardFace = useCardView;
  if (cardFace && data.length > 0 && !isGrouped) {
    const renderMobileCard = buildMobileCardRenderer();

    // The card list's pager. Under server pagination `data` is one page of
    // the match set, so without it a card list never reached past its first
    // page. It turns the same page the table's pager turns, with the table's
    // words, at a touch size, and returns the reader to the top of the list.
    // objectstack#36407 — a host that loads as the list scrolls
    // (`onLoadMore`) pages nothing, so the cards draw no pager, as the table
    // draws none: the next window comes as the card scroller nears its end.
    const cardPageCount = manualPaginationOn && !onLoadMore && typeof resolvedTotalMatching === 'number' && manualPageSize > 0
      ? Math.ceil(resolvedTotalMatching / manualPageSize)
      : 1;
    const cardPage = Math.min(Math.max(1, manualPage ?? 1), cardPageCount);
    const goToCardPage = (next: number, from: HTMLElement) => {
      from.closest('[data-testid="object-grid-card-scroller"]')?.scrollTo({ top: 0 });
      manualOnPageChange(Math.min(cardPageCount, Math.max(1, next)));
    };
    const cardPager = cardPageCount > 1 ? (
      <div data-testid="object-grid-card-pager" className="flex items-center justify-center gap-1 px-2 pb-2">
        <Button variant="outline" size="icon" className="h-11 w-11" onClick={(e) => goToCardPage(1, e.currentTarget)} disabled={cardPage === 1} aria-label={t('table.firstPage')}>
          <ChevronsLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" className="h-11 w-11" onClick={(e) => goToCardPage(cardPage - 1, e.currentTarget)} disabled={cardPage === 1} aria-label={t('table.previousPage')}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="px-2 text-xs text-muted-foreground tabular-nums" data-testid="object-grid-card-page-info">
          {t('table.pageInfo', { current: cardPage, total: cardPageCount })}
        </span>
        <Button variant="outline" size="icon" className="h-11 w-11" onClick={(e) => goToCardPage(cardPage + 1, e.currentTarget)} disabled={cardPage === cardPageCount} aria-label={t('table.nextPage')}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" className="h-11 w-11" onClick={(e) => goToCardPage(cardPageCount, e.currentTarget)} disabled={cardPage === cardPageCount} aria-label={t('table.lastPage')}>
          <ChevronsRight className="h-4 w-4" />
        </Button>
      </div>
    ) : null;

    // objectui#13134 — the card list scrolls in a box of its own, as the
    // table does in its own body. Its host bounds it (`ListView`'s view area
    // is `overflow-hidden`), so without this box a list taller than the
    // screen was clipped with nothing to scroll, and a host could not leave
    // room at its end: padding inside a clipping box makes no scroll room.
    //
    // `data-fab-clearance` marks it as the scroller whose end a host's
    // floating button can cover. The host that draws such a button pads it
    // from outside (the console object page does, for its phone create
    // button), so this component learns nothing about buttons it does not
    // draw: a DOM attribute, the same posture as `data-fab-yield`, rather
    // than a prop or an export. With no such host it is unpadded.
    return (
      <>
        <div
          key="cards"
          // objectstack#35883 — the cards' root, for the list page's scope and
          // the page's 「Select」, as the table's root is below.
          ref={setGridRoot}
          className={cn('h-full overflow-y-auto overflow-x-hidden', selectionBarClearance)}
          data-fab-clearance=""
          data-testid="object-grid-card-scroller"
          {...gridRegionProps}
        >
        {gridTitle}
        {gridDescription}
        {withheldFieldsNote}
        {groupingDraftOnlyNote}
        {groupsPartialNote}
        <div className="space-y-2 p-2">
          {/* objectstack#46431 — one read of the records the cards name, as for the rows below. */}
          <ReferenceReads>{data.map(renderMobileCard)}</ReferenceReads>
        </div>
        {cardPager}
        </div>
        {selectionBar && <FloatingSelectionBarAnchor>{selectionBar}</FloatingSelectionBarAnchor>}
        {navigation.isOverlay && (
          <NavigationOverlay
            {...navigation}
            title={detailTitle}
            {...recordOverlayShellProps}
          >
            {(record) => renderRecordDetail(record)}
          </NavigationOverlay>
        )}
        {bulkDialog}
      </>
    );
  }

  // Row height cycle handler (plain function, not hook — after early returns)
  const cycleRowHeight = () => {
    setRowHeightMode(prev => {
      if (prev === 'compact') return 'short';
      if (prev === 'short') return 'medium';
      if (prev === 'medium') return 'tall';
      if (prev === 'tall') return 'extra_tall';
      return 'compact';
    });
  };

  const rowHeightIcons = { compact: Rows4, short: Rows3, medium: Rows2, tall: AlignJustify, extra_tall: AlignJustify };
  const RowHeightIcon = rowHeightIcons[rowHeightMode];

  // Grid toolbar (row height toggle + export)
  // Hide row-height toggle when parent (e.g., ListView) controls density externally,
  // signaled by `hideRowHeightToggle` prop on schema.
  //
  // NON-AUTHOR SURFACE — `hideRowHeightToggle` is deliberately absent from
  // `GRID_QUERY_INPUTS` (maintainer ruling, 2026-08-18, objectui#5091), so this
  // cast read is deliberate, not missed. It is the host's own signal, written
  // by the embedding view when IT owns density (`plugin-list/src/ListView.tsx`
  // :1866 sets it unconditionally); the author-facing way to ask for a density
  // is `rowHeight`, which IS declared. `ComponentPropsMap['object-grid']` is a
  // `strictObject` and rejects this key by name, so publishing it would offer a
  // key the save gate refuses. Pinned by
  // `__tests__/gridNonAuthorKeys.test.tsx`.
  const showRowHeightToggle = schema.rowHeight !== undefined && !(schema as any).hideRowHeightToggle;
  // Export is offered only when configured AND not blocked: configured is the
  // declared block or, over an object, the default one (objectstack#39475,
  // `exportOptions` above); blocked is by the view's
  // `operations.export`, or by the object's resolved export verdict
  // (`objectExportOffered`: `userActions.exportCsv` over the bucket default,
  // ANDed with the server's effective API operation set, objectstack#3391 /
  // objectstack#35619). Missing set → the object's own verdict alone.
  const exportEnabled =
    !!exportOptions &&
    exportableFormats.length > 0 &&
    schema.operations?.export !== false &&
    objectExportOffered;
  const hasToolbar = exportEnabled || showRowHeightToggle;
  const rowHeightLabel = {
    compact: t('grid.rowHeight.compact'),
    short: t('grid.rowHeight.short'),
    medium: t('grid.rowHeight.medium'),
    tall: t('grid.rowHeight.tall'),
    extra_tall: t('grid.rowHeight.extraTall'),
  }[rowHeightMode];
  const gridToolbar = hasToolbar ? (
    <div className="flex items-center justify-end gap-1 px-2 py-1">
      {/* Row height toggle */}
      {showRowHeightToggle && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-muted-foreground hover:text-primary text-xs"
          onClick={cycleRowHeight}
          title={t('grid.rowHeight.current', { mode: rowHeightLabel })}
        >
          <RowHeightIcon className="h-3.5 w-3.5 me-1.5" />
          <span className="hidden sm:inline">{rowHeightLabel}</span>
        </Button>
      )}

      {/* Export */}
      {exportEnabled && (
        <Popover open={showExport} onOpenChange={setShowExport}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-muted-foreground hover:text-primary text-xs"
            >
              <Download className="h-3.5 w-3.5 me-1.5" />
              <span className="hidden sm:inline">{t('grid.export')}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-48 p-2">
            <div className="space-y-1">
              {exportableFormats.map(format => (
                <Button
                  key={format}
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start h-8 text-xs"
                  disabled={exportBusy}
                  onClick={() => handleExport(format)}
                >
                  {exportBusy
                    ? <Loader2 className="h-3.5 w-3.5 me-2 animate-spin" />
                    : <Download className="h-3.5 w-3.5 me-2" />}
                  {t('grid.exportAs', { format: format.toUpperCase() })}
                </Button>
              ))}
              {exportError && (
                <div
                  className="px-2 py-1 text-xs text-destructive"
                  role="alert"
                >
                  {exportError}
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  ) : null;

  // objectui#12528 — a host that passes `onColumnSummaryChange` draws the
  // summaries in its own footer row: the grid draws none and reports, through
  // `FooterSummaryReport` mounted where the row would be, what it would have
  // drawn. Mounted in the same place, so whatever withholds the row (a
  // grouped grid, the card view, a loading or error face) reports `null`.
  // Without such a host the table draws them (`summaryRow`, objectstack#35548).
  const summaryColumnsShown: Array<{ accessorKey: string; header?: React.ReactNode }> = hasSummary
    ? orderedColumns.filter((col: { accessorKey: string }) => summaries.has(col.accessorKey))
    : [];
  const summaryFooter = hasSummary && onColumnSummaryChange ? (
    <FooterSummaryReport
      summaries={summaryColumnsShown.map((col) => ({
        key: String(col.accessorKey),
        header: typeof col.header === 'string' ? col.header : String(col.accessorKey),
        label: summaries.get(col.accessorKey)!.label,
      }))}
      onChange={onColumnSummaryChange}
    />
  ) : null;

  // Render grid content: grouped (recursive nested headers + leaf table) or
  // flat (single table). Multi-level grouping renders one `GroupRow` per level
  // with progressive indentation; the deepest level hosts the data table.
  // Resolve the small grey caption (field label) and a soft colored pill
  // class for a group header. Only fields of type select/status get colored
  // pills — matching the cell renderer's color scheme so the same value
  // looks the same in the grouped header and the cell.
  // The caption is the grouping level's own `label` where it declares one
  // (`GroupingFieldSchema.label`), else the field's label as before. The
  // level is found by its field NAME: a dropped earlier level (masked,
  // draft-only, package-withheld, unreadable) moves the drawn levels up a
  // depth, so a depth lookup would miss.
  const groupingLevels = usableGroupingFields(schema.grouping?.fields);
  const resolveGroupHeader = (field: string, label: string) => {
    const fieldDef = objectSchema?.fields?.[field] as any;
    const fieldLabel = groupingLevelLabel(groupingLevelOf(groupingLevels, field), displayLocale)
      ?? (schema.objectName
        ? resolveFieldLabel(schema.objectName, field, fieldDef?.label || field)
        : (fieldDef?.label || field));
    let labelColorClass: string | undefined;
    let labelColorStyle: React.CSSProperties | undefined;
    const ftype = fieldDef?.type;
    if (ftype === 'select' || ftype === 'status') {
      const opts = fieldDef?.options
        ? translateOptions(schema.objectName, field, fieldDef.options)
        : undefined;
      const matched = Array.isArray(opts)
        ? opts.find((o: any) => String(o.label) === label || String(o.value) === label)
        : undefined;
      // Same resolution as the cell below the header (`SelectCellRenderer`):
      // a declared hex renders as declared (objectui#5141/#5183), a declared
      // family name resolves to its palette family, and an option with no
      // declared colour renders neutral (objectstack#36882). `labelColorStyle` carries
      // the CSS custom properties the hex className reads — the pill needs
      // BOTH halves or it references undefined variables.
      const hexBadge = getBadgeHexAppearance(matched?.color);
      labelColorClass = hexBadge
        ? hexBadge.className
        : getBadgeColorClasses(matched?.color, matched?.value ?? label);
      labelColorStyle = hexBadge?.style;
    }
    return { fieldLabel, labelColorClass, labelColorStyle };
  };

  // [objectui#7189] What a server-grouped open leaf draws after its rows: its
  // error, its loading line, or — when the group spans more than one page —
  // the group's own pager, driven by the header's count. Turning it asks the
  // server for the group's next page, so every row of every group is
  // reachable. objectui#12620: drawn in the band's footer row of the one table.
  const renderServerGroupFooter = (group: typeof groups[number]): React.ReactNode => {
    const held = groupRows.pages[group.key];
    if (held?.error) {
      return (
        <p data-testid={`group-rows-error-${group.key}`} className="sticky start-0 w-max px-3 py-2 text-xs text-destructive">
          {held.error.message}
        </p>
      );
    }
    if (!held || (held.loading && held.rows.length === 0)) {
      return (
        <p data-testid={`group-rows-loading-${group.key}`} className="sticky start-0 w-max px-3 py-2 text-xs text-muted-foreground">
          {t('grid.loading')}
        </p>
      );
    }
    const pageCount = Math.max(1, Math.ceil(group.count / serverPageSize));
    if (pageCount <= 1) return undefined;
    const page = Math.min(held.page, pageCount);
    const goTo = (next: number) => groupRows.setPage(group.key, Math.min(pageCount, Math.max(1, next)));
    return (
      <div data-testid={`group-pager-${group.key}`} className="sticky start-0 flex w-max items-center gap-4 px-3 py-1.5">
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{t('table.rowsPerPage')}:</span>
          <Select value={String(serverPageSize)} onValueChange={(size) => setServerPageSize(Number(size))}>
            <SelectTrigger className="h-7 w-20 px-2 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from(new Set([5, 10, 20, 50, 100, serverPageSize])).sort((a, b) => a - b).map((n) => (
                <SelectItem key={n} value={String(n)}>{n}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {t('table.pageInfo', { current: page, total: pageCount })}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => goTo(1)} disabled={page === 1} aria-label={t('table.firstPage')}>
              <ChevronsLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => goTo(page - 1)} disabled={page === 1} aria-label={t('table.previousPage')}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => goTo(page + 1)} disabled={page === pageCount} aria-label={t('table.nextPage')}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => goTo(pageCount)} disabled={page === pageCount} aria-label={t('table.lastPage')}>
              <ChevronsRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    );
  };

  // [objectui#13234] A group's heading: a date-family key reads as its cell
  // reads; the group's own label (its sort key) everywhere else.
  const groupHeadingOf = (group: typeof groups[number]): string => {
    const temporalFace = temporalGroupFaces.get(group.field);
    return (temporalFace && temporalCellText(temporalFace, group.keyValues[group.field], displayLocale))
      || group.label;
  };
  // The rows an open leaf group draws: a server-grouped group's current page,
  // or the rows grouped in hand.
  const leafRowsOf = (group: typeof groups[number]): any[] =>
    patchedRows(serverGroupedFetch ? (groupRows.pages[group.key]?.rows ?? []) : group.rows);

  // objectui#12620 — the groups on this page of groups, flattened into the
  // one table's bands in display order: each group's band, then (open leaf)
  // its rows, then (open parent) its subgroups. A collapsed group keeps its
  // band and draws nothing under it.
  const groupBandsOf = (list: typeof groups): NonNullable<ObjectGridDataTableSchema['rowGroups']> => {
    const bands: NonNullable<ObjectGridDataTableSchema['rowGroups']> = [];
    const visit = (group: typeof groups[number]) => {
      const { fieldLabel, labelColorClass, labelColorStyle } = resolveGroupHeader(group.field, group.label);
      const heading = groupHeadingOf(group);
      const openLeaf = !group.collapsed && group.subgroups.length === 0;
      bands.push({
        key: group.key,
        depth: group.depth,
        band: (
          <GroupRow
            groupKey={group.key}
            label={heading}
            count={group.count}
            collapsed={group.collapsed}
            aggregations={group.aggregations}
            fieldLabel={group.depth === 0 ? fieldLabel : undefined}
            labelColorClass={labelColorClass}
            labelColorStyle={labelColorStyle}
            depth={group.depth}
            onToggle={toggleGroup}
          />
        ),
        rows: !openLeaf ? [] : leafRowsOf(group),
        footer: openLeaf && serverGroupedFetch ? renderServerGroupFooter(group) : undefined,
      });
      if (!group.collapsed) group.subgroups.forEach(visit);
    };
    list.forEach(visit);
    return bands;
  };

  // Grouped pagination — paginate whole top-level groups so a group is never
  // split across pages. Clamp the current page in case the group count shrank.
  const totalGroupPages = Math.max(1, Math.ceil(groups.length / groupedPageSize));
  const safeGroupedPage = Math.min(groupedPage, totalGroupPages);
  const pagedGroups = groups.slice(
    (safeGroupedPage - 1) * groupedPageSize,
    safeGroupedPage * groupedPageSize,
  );

  // [objectstack#28461] The open leaf groups the bands below draw rows for, in
  // the same order, for a host that steps through a group's rows
  // (`onRowGroupsChange`). A nested group is named by its path of headings.
  const shownRowGroups: ObjectGridRowGroup[] = [];
  if (isGrouped && onRowGroupsChange) {
    const visit = (group: typeof groups[number], trail: readonly string[]) => {
      if (group.collapsed) return;
      const path = [...trail, groupHeadingOf(group)];
      if (group.subgroups.length > 0) {
        group.subgroups.forEach((sub) => visit(sub, path));
        return;
      }
      const rows = leafRowsOf(group);
      if (rows.length > 0) shownRowGroups.push({ key: group.key, label: path.join(' › '), rows });
    };
    pagedGroups.forEach((group) => visit(group, []));
  }

  const groupedPager = groups.length > 0 && totalGroupPages > 1 ? (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-3 sm:px-4 py-2 border-t">
      <div className="flex items-center gap-2">
        <span className="text-xs sm:text-sm text-muted-foreground">{t('table.rowsPerPage')}:</span>
        {/* The shared `Select`, drawn as the DataTable pager draws its own
            size picker (objectui#11865); it was a browser-native `<select>`.
            A pick writes the same number and returns to page 1, as before. */}
        <Select
          value={String(groupedPageSize)}
          onValueChange={(size) => { setGroupedPageSize(Number(size)); setGroupedPage(1); }}
        >
          <SelectTrigger className="h-8 w-20 px-2">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {/* The active size is merged in, as the DataTable pager does, so the
                selector shows the size in force even when it is not one of the
                steps: the spec's display default is not (objectui#9853). */}
            {Array.from(new Set([5, 10, 20, 50, 100, groupedPageSize])).sort((a, b) => a - b).map((n) => (
              <SelectItem key={n} value={String(n)}>{n}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs sm:text-sm text-muted-foreground">
          {t('table.pageInfo', { current: safeGroupedPage, total: totalGroupPages })}
        </span>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" onClick={() => setGroupedPage(1)} disabled={safeGroupedPage === 1} aria-label={t('table.firstPage')}>
            <ChevronsLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setGroupedPage(Math.max(1, safeGroupedPage - 1))} disabled={safeGroupedPage === 1} aria-label={t('table.previousPage')}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setGroupedPage(Math.min(totalGroupPages, safeGroupedPage + 1))} disabled={safeGroupedPage === totalGroupPages} aria-label={t('table.nextPage')}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setGroupedPage(totalGroupPages)} disabled={safeGroupedPage === totalGroupPages} aria-label={t('table.lastPage')}>
            <ChevronsRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  // Every branch fills the remaining height (flex-1 + min-h-0), so its
  // scroller is bounded and the selection bar floated at its end stays in view
  // (objectstack#35678).
  //
  // objectstack#26896 — on a phone (`useCardView`, the plain list's card
  // breakpoint) a grouped list draws the same bands in the same order, each
  // followed by its rows as the plain list's cards and by its footer (a
  // server-grouped group's pager), in one vertical scroller like the plain
  // card list's. A band keeps its toggle and count, `groupedPager` still
  // pages whole groups, and the desktop table's columns never reach a phone.
  const gridContent = isGrouped && cardFace ? (
    <div className="flex flex-col flex-1 min-h-0">
      <div
        className={cn('flex-1 min-h-0 overflow-y-auto overflow-x-hidden', selectionBarClearance)}
        data-fab-clearance=""
        data-testid="grouped-grid-card-scroller"
      >
        {(() => {
          const renderMobileCard = buildMobileCardRenderer();
          return groupBandsOf(pagedGroups).map((group) => (
            <div key={group.key} data-testid="grouped-grid-card-band">
              {group.band}
              {group.rows.length > 0 && (
                <div className="space-y-2 px-2 pb-2">{group.rows.map(renderMobileCard)}</div>
              )}
              {group.footer}
            </div>
          ));
        })()}
      </div>
      {selectionBar && <FloatingSelectionBarAnchor>{selectionBar}</FloatingSelectionBarAnchor>}
      {groupedPager}
    </div>
  ) : isGrouped ? (
    <div className="flex flex-col flex-1 min-h-0">
      {/* One scroller for the one grouped table (objectui#12620): it holds
          both scrollbars, and the table's sticky header sticks to its top
          over every band. It draws the shared overflow affordance
          (objectui#12708): with a right-pinned column the shadow sits at that
          column's seam, otherwise at the box's right edge. */}
      <HorizontalOverflowBox
        seam={pinnedRightCols.length > 0 ? 'pinned' : 'edge'}
        outerClassName="flex flex-col flex-1 min-h-0"
        className={cn('flex-1 min-h-0 overflow-auto [-webkit-overflow-scrolling:touch]', selectionBarClearance)}
        data-testid="grouped-grid-scroller"
      >
        <div className="min-w-max">
          <SchemaRenderer schema={buildGroupedTableSchema(groupBandsOf(pagedGroups))} />
        </div>
      </HorizontalOverflowBox>
      {selectionBar && <FloatingSelectionBarAnchor>{selectionBar}</FloatingSelectionBarAnchor>}
      {groupedPager}
      {fieldHistoryPopover}
    </div>
  ) : (
    <div className="flex flex-col flex-1 min-h-0">
      <div
        ref={inlineActionFold.hostRef}
        className="flex flex-col flex-1 min-h-0"
        data-row-actions-inline={inlineActionFold.folded ? 'folded' : undefined}
        data-row-actions-column={overlayActionsColumn ? 'overlay' : undefined}
      >
        <SchemaRenderer schema={dataTableSchema} />
      </div>
      {summaryFooter}
      {fieldHistoryPopover}
    </div>
  );

  // objectui#11068 — `emptyState`: what the grid draws INSTEAD of an empty
  // table, through the same shared component (`DataEmptyState`) and the same
  // icon resolver (`resolveIcon`) `ListView` draws a list's empty state with,
  // so one key means one picture on both surfaces.
  //
  // Drawn only when the author declared it, the grid holds no row to draw (no
  // group, when grouped) and nothing is loading — and NOT when a term typed
  // into this grid's own server-side search box is what emptied it: replacing
  // the table there would take the search box with it, and the user could not
  // clear the term. That case keeps the table's own "no results" row. Rows the
  // browser filters itself never reach here: `data` still holds them.
  //
  // A member left out keeps the grid's default: `DataEmptyState`'s own glyph
  // (an icon name that resolves to nothing is the same as none), the table's
  // "No results found" heading, and no message line. No add-record action, as
  // the table's empty row draws none either.
  //
  // objectui#12270 — the one action it does draw is the authored `link`,
  // `{ label, url }`, through the one shared `EmptyStateLink` that `ListView`'s
  // empty state draws it with, so the click is the action runner's navigation
  // (`classifyNavigationTarget`) here too. ⛔ No scheme test of its own.
  //
  // objectui#11227 — `title` and `message` are the spec's `I18nLabel`: a plain
  // string or an inline locale map. Each is resolved against the display locale
  // the way `description` above is, so a map draws its locale's entry instead of
  // reaching `DataEmptyState` as an object (React refuses an object child). A map
  // with no usable entry resolves to nothing and keeps that member's default.
  const authoredEmptyState = schema.emptyState;
  const authoredEmptyTitle = resolveInlineI18nLabel(authoredEmptyState?.title, displayLocale);
  const authoredEmptyMessage = resolveInlineI18nLabel(authoredEmptyState?.message, displayLocale);
  const searchEmptiedRows = manualSearchOn && manualSearch.trim() !== '';
  const holdsNoRows = !loading && (isGrouped ? groups.length === 0 : data.length === 0);
  const drawsAuthoredEmptyState = authoredEmptyState != null
    && holdsNoRows
    && !searchEmptiedRows;
  // objectui#13142 — with no authored `emptyState`, an empty grid used to fall
  // through to the table's own empty row, "No results found / Try adjusting
  // your filters or search query.", which is the right sentence only when the
  // USER's query emptied it. Over an object that has no record and a grid
  // nobody searched, there is no filter to adjust. So the grid tells the two
  // apart, the way `ListEmptyState` (plugin-list) does, with the same `list.*`
  // copy:
  //
  // - a search term (this grid's own box, or the host's `search`) is the
  //   user's query: the table stays, with its row and its search box, so the
  //   term can be cleared;
  // - the declared `filter` alone is the view's, not the user's: "No matching
  //   records / No records match this view's filter." — never the first-run
  //   invitation over an object that may be full of records (objectui#4155);
  // - neither: the first-run copy, "Nothing here yet / Create your first
  //   record to get started.", which points at the host's own create control.
  //
  // This grid has no user-filter or quick-filter control of its own. The one
  // host that merges its user's filters into `filter` (`ListView`, for a grid
  // grouping on the server) draws its own empty state in place of this grid,
  // once the grid has told it that the query matched nothing (`hostedFetch`).
  const userQueryEmptiedRows = querySearchTerm.trim() !== '';
  const drawsDefaultEmptyState = authoredEmptyState == null
    && holdsNoRows
    && !userQueryEmptiedRows;
  const viewFilterEmptiedRows = schemaFilter !== undefined;
  // objectstack#25898 — the two cases `ListEmptyState` tells apart, the same
  // way: a declared filter naming the signed-in user (the "my …" view) emptied
  // the grid because the caller has none yet; and with no filter, a caller
  // KNOWN not to hold the create grant (the `listNew` row, asked once the
  // permission answer has loaded — an unloaded provider answers every grant
  // closed) is told there is nothing here they can see, never invited to
  // create the first record.
  //
  // The filter is read as `ListEmptyState`'s `filterNamesCurrentUser` reads it,
  // shape-agnostic: some string comparand is the caller's id (the host usually
  // resolved the placeholder already) or the `{current_user_id}` placeholder
  // itself. Neither package depends on the other, so the walk is restated here.
  const namesCurrentUser = (node: unknown): boolean => {
    if (typeof node === 'string') {
      return /^\$?\{current_user_id\}$/.test(node)
        || (!!filterScope.currentUserId && node === filterScope.currentUserId);
    }
    if (Array.isArray(node)) return node.some(namesCurrentUser);
    if (node && typeof node === 'object') return Object.values(node).some(namesCurrentUser);
    return false;
  };
  const ownFilterEmptiedRows = viewFilterEmptiedRows && namesCurrentUser(schemaFilterSource);
  const createKnownDenied = perms.isLoaded && !resolveAffordance('listNew', affordanceSource).allowed;
  const defaultEmptyCopy = ownFilterEmptiedRows
    ? { title: 'list.ownedNoneTitle', message: 'list.ownedNoneMessage' }
    : viewFilterEmptiedRows
      ? { title: 'list.noMatches', message: 'list.viewFilterNoMatchesMessage' }
      : createKnownDenied
        ? { title: 'list.noneVisibleTitle', message: 'list.noneVisibleMessage' }
        : { title: 'list.firstRunTitle', message: 'list.firstRunMessage' };
  const AuthoredEmptyIcon = drawsAuthoredEmptyState ? resolveIcon(authoredEmptyState?.icon) : null;
  const renderedGridContent = drawsDefaultEmptyState ? (
    <DataEmptyState
      data-testid="object-grid-empty-state"
      className="flex-1 min-h-[200px]"
      title={t(defaultEmptyCopy.title)}
      description={t(defaultEmptyCopy.message)}
    />
  ) : drawsAuthoredEmptyState ? (
    <DataEmptyState
      data-testid="object-grid-empty-state"
      className="flex-1 min-h-[200px]"
      // The annotation the other `resolveIcon` seam call sites carry: it returns
      // a STABLE, cached component per icon name; it does not create one during
      // render. The rule cannot see that through a call.
      // eslint-disable-next-line react-hooks/static-components
      icon={AuthoredEmptyIcon ? <AuthoredEmptyIcon className="size-5 text-muted-foreground" /> : undefined}
      title={authoredEmptyTitle || t('table.noResults')}
      description={authoredEmptyMessage || undefined}
      action={authoredEmptyState?.link
        ? <EmptyStateLink link={authoredEmptyState.link} displayLocale={displayLocale} />
        : undefined}
    />
  ) : (
    // objectstack#46431 — one read of the records the cells name, not one per row.
    <ReferenceReads>{gridContent}</ReferenceReads>
  );

  // A row save's 409, on the record surfaces' own dialog (objectui#12292).
  // The cards edit no cell in place, so this dialog and the two after it are
  // drawn by the last return alone.
  const rowConflictDialog = (
    <ConcurrentUpdateDialog
      open={!!rowConflict}
      conflict={rowConflict}
      onReload={() => settleRowConflict('reload')}
      onOverwrite={() => settleRowConflict('overwrite')}
      onCancel={() => settleRowConflict('cancel')}
    />
  );

  // objectstack#35685 — the confirm before a list cell moves a state-machine
  // field. Focus goes back to the cell, which the table hands it.
  const stateChangeDialog = (
    <AlertDialog open={stateChange !== null} onOpenChange={(open) => { if (!open) settleStateChange(false); }}>
      <AlertDialogContent onCloseAutoFocus={(e) => e.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('grid.stateChange.title', { field: stateChange?.field ?? '' })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('grid.stateChange.description', {
              field: stateChange?.field ?? '',
              from: stateChange?.from ?? '',
              to: stateChange?.to ?? '',
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <StageChangeStarts flows={stateChangeStarts} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t('grid.stateChange.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => settleStateChange(true)}>{t('grid.stateChange.confirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return (
    <>
    <div ref={setRootRef} className="relative h-full flex flex-col" data-object-grid-root="" onKeyDown={handleUndoKeyDown} {...gridRegionProps}>
      {/* Re-fetch indicator while existing rows remain visible (filter/sort
          change). The initial-load skeleton above handles the empty case. */}
      <RefreshIndicator active={loading && data.length > 0} ariaLabel={t('grid.refreshing')} />
      {pullDistance > 0 && (
        <div
          className="flex items-center justify-center text-xs text-muted-foreground"
          style={{ height: pullDistance }}
        >
          {isRefreshing ? t('grid.refreshing') : t('grid.pullToRefresh')}
        </div>
      )}
      {gridTitle}
      {gridDescription}
      {withheldFieldsNote}
      {groupingDraftOnlyNote}
      {groupsPartialNote}
      {gridToolbar}
      <GridHeaderMenuProvider value={hostHeaderMenu === true} describeColumn={describeColumn}>
        <GridCellSelectionProvider value={gridCellSelection}>{renderedGridContent}</GridCellSelectionProvider>
      </GridHeaderMenuProvider>
      {isGrouped && onRowGroupsChange && (
        <RowGroupsReport groups={shownRowGroups} settling={groupRowsSettling} onChange={onRowGroupsChange} />
      )}
      {navigation.isOverlay && (
        <NavigationOverlay
          {...navigation}
          title={detailTitle}
          {...recordOverlayShellProps}
        >
          {(record) => renderRecordDetail(record)}
        </NavigationOverlay>
      )}
      {rowConflictDialog}
      {stateChangeDialog}
      {hostCellSelection && rangeSave.renderDialog()}
      {requiredPrompt.renderDialog()}
    </div>
    {bulkDialog}
    </>
  );
};
