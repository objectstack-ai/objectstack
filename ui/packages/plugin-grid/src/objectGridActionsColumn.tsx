/**
 * The Actions column of `ObjectGrid` (`./ObjectGrid.tsx`) and the pinned column
 * sets it joins, moved out of the component verbatim (objectstack#25994, slice
 * 8). A plain function: it runs below the component's early returns.
 */

import React from 'react';
import type { ObjectGridSchema } from '@object-ui/types';
import { useAction, usePredicateScope, useCapabilityGate } from '@object-ui/react';
import { isActionSwitchedOff, statedActionRecord } from '@object-ui/core';
import { PINNED_RIGHT_SEAM_SHADOW_CLASSES } from '@object-ui/components';
import { resolveRowRecordCrudAffordance } from './rowCrudAffordances';
import { useRecordCrudVerdicts } from './hooks/useRecordCrudVerdicts';
import type { RowApprovalLocks } from './hooks/useRowApprovalLocks';
import { resolveLegacyRowActions } from './resolveLegacyRowActions';
import { RowActionMenu, planRowActionMenu, type RowActionMenuProps } from './components/RowActionMenu';
import {
  RowActionsOverlay, ROW_ACTIONS_OVERLAY_CELL_CLASSES, ROW_ACTIONS_OVERLAY_HEADER_CLASSES,
} from './objectGridRowActionsOverlay';
import { rowRecordId } from './objectGridLinkCell';
import { useGridTranslation } from './objectGridTranslations';
import type { resolveObjectGridPersistedColumns } from './objectGridPersistedColumns';
import type { resolveRowCrudAffordances } from './rowCrudAffordances';
import type { ObjectGridComponentProps } from './ObjectGrid';

type RowCrudAffordances = ReturnType<typeof resolveRowCrudAffordances>;

/** What both resolvers below read to answer whether a row offers an action. */
type RowActionOfferInputs = {
  schema: ObjectGridSchema;
  data: any[];
  objectSchema: any;
  operations: ObjectGridSchema['operations'] | { update: boolean; delete: boolean };
  resolvedRowActionDefs: ReturnType<typeof resolveLegacyRowActions>['defs'];
  wantEditAction: boolean;
  wantDeleteAction: boolean;
  mayInvokeRowAction: ReturnType<typeof useCapabilityGate>;
  rowOperations: ObjectGridComponentProps['rowOperations'];
  canEdit: RowCrudAffordances['canEdit'];
  canDelete: RowCrudAffordances['canDelete'];
  recordVerdict: ReturnType<typeof useRecordCrudVerdicts>;
  /**
   * objectstack#36911 — the locks of the rows on screen, the data layer's one
   * lock read the select-first cells ask (`useRowApprovalLocks`, ADR-0162 D9).
   * A row a read ANSWERED as locked, by either lock, offers no Edit. Delete
   * reads the reason first: a CLOSED row (`lockReason: 'closed_state'`, its
   * own state or its master's) offers no Delete, because the server refuses a
   * caller's delete of it (ADR-0162 D6). Under `approval` the published rule
   * stays (objectstack#37231): a record held by ITS OWN approval keeps Delete,
   * because the server deletes such a record and cancels its request; a
   * master-detail line held because its MASTER is held (`lockSource:
   * 'master'`) offers no Delete, because the detail-row lock hook refuses that
   * delete with `RECORD_LOCKED`.
   */
  approvalLocks: RowApprovalLocks;
  predicateScope: ReturnType<typeof usePredicateScope>;
  onEdit: ObjectGridComponentProps['onEdit'];
  onDelete: ObjectGridComponentProps['onDelete'];
  editPredicates: RowCrudAffordances['editPredicates'];
  deletePredicates: RowCrudAffordances['deletePredicates'];
  /** objectstack#46178 — opens the row's own record, on a list whose rows lead to another (`RowActionMenuProps.onOpen`). */
  onOpen?: (row: any) => void;
  /**
   * objectstack#33230 — draw no inline button: every primary action renders at
   * the top of its row's "⋮" menu instead. `ObjectGrid` sets it while the
   * table overflows its scroll box with the buttons drawn
   * (`./objectGridInlineActionFold`).
   */
  foldInlineRowActions?: boolean;
};

/**
 * Whether a row offers an action: the plan `RowActionMenu` renders a row's
 * menus from, once the capability gate, the per-record predicates and the
 * record-level verdicts are applied. A plain function, so `ObjectGrid` reads it
 * above its early returns too (objectstack#39435: a list page's rows are
 * selectable when one of them offers an action, so the selection bar can lift
 * it).
 */
export function resolveObjectGridRowActionOffer({
  schema, data, objectSchema, operations, resolvedRowActionDefs, wantEditAction, wantDeleteAction,
  mayInvokeRowAction, rowOperations, canEdit, canDelete, recordVerdict, approvalLocks, predicateScope,
  onOpen, onEdit, onDelete, editPredicates, deletePredicates, foldInlineRowActions = false,
}: RowActionOfferInputs) {
  // `operations`, the row-action lists and the row CRUD affordance verdict are
  // resolved further up, next to the permission reads they AND with — the
  // Actions column's render path sits BELOW the error / loading early returns,
  // and [#4296] the record-level verdict they feed is fetched by a hook, which
  // may not sit behind a conditional return. Nothing here is a hook, so this
  // reads the same above those returns as below them.
  const hasActions = !!(operations && (operations.update || operations.delete));
  const hasRowActions = resolvedRowActionDefs.length > 0 || wantEditAction || wantDeleteAction || !!onOpen;

  // objectui#12708 — the Actions column is drawn only when a row on screen
  // OFFERS something: its plan, the one `RowActionMenu` renders the row's cell
  // from, holds an inline button or a menu item once its capability gate, its
  // per-record predicates and the record-level verdicts are applied. Wiring
  // alone (`operations`, a declared list) used to draw an empty column over
  // rows that offer nothing. One row is enough, so the read stops at the first.
  const rowActionDefsGated = (resolvedRowActionDefs as any[]).filter((d) => mayInvokeRowAction(d?.requiredPermissions) && !isActionSwitchedOff(d));
  // NON-AUTHOR SURFACE — see the `maxInlineActions` prop below.
  const maxInlineRowActions: number = foldInlineRowActions ? 0 : ((schema as any).maxInlineRowActions ?? 1);
  /**
   * objectstack#36911 — is this row locked (closed, or held by a locking
   * approval: its own, or, for a master-detail line, its master's), by a lock
   * read that ANSWERED? The row is handed to the hook as no row at all, so its
   * `approval_status` column does not stand in: a read refused (501), failed,
   * answering `null` (a row the reader cannot read) or not yet asked leaves
   * Edit where the menu had it. An answer arriving re-renders the grid. The
   * select-first cells read the same hook with the column fallback, and say
   * which lock holds the row; the menu offers what the server is known to
   * refuse, never less on a guess.
   */
  const lockAnswered = (row: any): boolean => approvalLocks.isLocked(rowRecordId(row), null);
  /**
   * And does the server refuse its delete? A closed row (either source,
   * ADR-0162 D6), or a line held by its MASTER's approval (objectstack#37231).
   * A row held by its own approval keeps Delete; only an answer takes it away.
   */
  const deleteRefusedAnswered = (row: any): boolean => approvalLocks.deleteRefused(rowRecordId(row));
  const rowCrudVerdicts = (row: any) => {
    // [objectui#8674] The CALLER's answer for this one row, ANDed in below.
    const rowOps = rowOperations?.(row);
    return {
      canEdit: resolveRowRecordCrudAffordance(
        canEdit && rowOps?.update !== false && !lockAnswered(row),
        recordVerdict(rowRecordId(row), 'update'),
      ),
      canDelete: resolveRowRecordCrudAffordance(
        canDelete && rowOps?.delete !== false && !deleteRefusedAnswered(row),
        recordVerdict(rowRecordId(row), 'delete'),
      ),
    };
  };
  const planRow = (row: any) =>
    planRowActionMenu({
      row,
      scope: predicateScope,
      actionDefs: rowActionDefsGated,
      maxInlineActions: maxInlineRowActions,
      ...rowCrudVerdicts(row),
      onOpen,
      onEdit,
      onDelete,
      editPredicates,
      deletePredicates,
      objectFields: objectSchema?.fields,
    });
  const rowOffersAction = (row: any): boolean => {
    const plan = planRow(row);
    return plan.inline.length > 0 || plan.menuCount > 0;
  };
  // A declared row action (`record_row`, or a legacy `rowActions` name the
  // object resolves), not the built-in Edit / Delete: the record itself offers
  // those once a row is opened, and a declared one it does not.
  const rowOffersDeclaredAction = (row: any): boolean => {
    if (rowActionDefsGated.length === 0) return false;
    const plan = planRow(row);
    return plan.inline.length > 0 || plan.custom.length > 0;
  };
  return {
    hasActions,
    hasRowActions,
    maxInlineRowActions,
    rowCrudVerdicts,
    /** This row's plan holds an inline button or a menu item. */
    rowOffersAction,
    /** A face-level answer: the table is wired for row actions at all. */
    tableOffersRowActions: hasActions || hasRowActions,
    /** A row on screen offers an action. One row is enough, so the read stops at the first. */
    anyRowOffersAction: (): boolean => (hasActions || hasRowActions) && data.some(rowOffersAction),
    /** A row on screen offers a declared row action, the built-in Edit / Delete aside. */
    anyRowOffersDeclaredAction: (): boolean => data.some(rowOffersDeclaredAction),
  };
}

/**
 * The persisted columns plus the Actions column when a row on screen offers an
 * action, split into the pinned and unpinned sets the table layout reads.
 * `ObjectGrid` calls it where these lines used to stand.
 */
export function resolveObjectGridActionsColumn({
  schema, data, objectName, objectSchema, persistedColumns, operations, resolvedRowActionDefs,
  wantEditAction, wantDeleteAction, mayInvokeRowAction, rowOperations, canEdit, canDelete,
  recordVerdict, approvalLocks, demandRowActions, predicateScope, onOpen, onEdit, onDelete, editPredicates,
  deletePredicates, executeAction, setRefreshKey, t, foldInlineRowActions = false, drawRowControls = true,
  rowActionsPlacement = 'column',
}: RowActionOfferInputs & {
  persistedColumns: ReturnType<typeof resolveObjectGridPersistedColumns>['persistedColumns'];
  /**
   * objectstack#36911 — a row's actions are reached for: asks the
   * record-grained verdicts and the page's approval locks
   * (`RowActionMenuProps.onActionsDemand`).
   */
  demandRowActions: () => void;
  /** The object the grid's rows are records of. */
  objectName: string | undefined;
  executeAction: ReturnType<typeof useAction>['execute'];
  setRefreshKey: React.Dispatch<React.SetStateAction<number>>;
  t: ReturnType<typeof useGridTranslation>['t'];
  /**
   * objectstack#35554 — `false` on a list page, whose rows carry no control at
   * all: no Actions column is drawn, and a row's actions are reached through
   * the page bar (its selection) and the row's context menu, which read the
   * same `rowActionMenuProps`. objectstack#39435 — `true` again on a list
   * page whose author switched selection off: no selection can lift a row's
   * actions there, so the row keeps its own.
   */
  drawRowControls?: boolean;
  /**
   * objectstack#40009 — where the row's actions are drawn: `'column'`, the
   * right-pinned Actions column; `'overlay'`, a column of no width whose cells
   * hold the actions at the row's end edge, shown on hover, on focus and
   * while the row's menu is open (`./objectGridRowActionsOverlay`). `ObjectGrid`
   * passes `'overlay'` when its host asks for it and while the table overflows.
   */
  rowActionsPlacement?: 'column' | 'overlay';
}) {
  const {
    hasActions, hasRowActions, maxInlineRowActions, rowCrudVerdicts, rowOffersAction, anyRowOffersAction,
  } = resolveObjectGridRowActionOffer({
    schema, data, objectSchema, operations, resolvedRowActionDefs, wantEditAction, wantDeleteAction,
    mayInvokeRowAction, rowOperations, canEdit, canDelete, recordVerdict, approvalLocks, predicateScope,
    onOpen, onEdit, onDelete, editPredicates, deletePredicates, foldInlineRowActions,
  });
  const drawActionsColumn = drawRowControls && anyRowOffersAction();

  /**
   * The props ONE row's "⋮" cell renders with — and, verbatim, the props its
   * context menu reads (objectstack#28434), so the two entry points resolve the
   * same items through the same handlers and the same confirm dialogs.
   */
  const rowActionMenuProps = (row: any): RowActionMenuProps => {
    // [objectui#8674] The CALLER's answer for this one row, resolved
    // once per row and ANDed into the two verdicts below. A host whose
    // refusal is per record (a system field the designer may not drop)
    // has no other place to put it: `operations` and the `onEdit` /
    // `onDelete` wiring are grid-level and identical for every row, so
    // the refusal used to live in the callback and fire AFTER the button
    // had been drawn and clicked. Narrowing only — see `rowOperations`.
    // Resolved by `rowCrudVerdicts`, the same call the column's draw
    // verdict above reads (objectui#12708).
    const rowVerdicts = rowCrudVerdicts(row);
    return {
      row,
      rowActionDefs: resolvedRowActionDefs as any[],
      objectFields: objectSchema?.fields,
      // NON-AUTHOR SURFACE — `maxInlineRowActions` is deliberately
      // absent from `GRID_QUERY_INPUTS` (maintainer ruling, 2026-08-18,
      // objectui#5091), so the cast read behind `maxInlineRowActions` (resolved
      // above, beside the column's draw verdict) is deliberate, not missed. It is
      // a host/internal switch for the inline-button budget before the
      // rest fold into the "⋮" menu — an embedder's layout call, set from
      // code (`apps/console/src/dev/DevRowActions.tsx:51`), never from a
      // view document. `ComponentPropsMap['object-grid']` is a
      // `strictObject` and rejects the key by name, so publishing it would
      // advertise a key the save gate refuses. The `?? 1` default is the
      // published behaviour and stays the one an author sees. Pinned by
      // `__tests__/gridNonAuthorKeys.test.tsx`.
      maxInlineActions: maxInlineRowActions,
      // [#4296] The object verdict ANDed with THIS row's record-level one.
      // It rides the same per-row channel the #2614 predicates ride —
      // `planRowActionMenu` conjoins `canEdit`/`canDelete` with
      // `visibleWhen` in one expression, so the item and the "⋮" guard read
      // one decision (#3562) and a hidden row grows no empty trigger. An
      // unanswered row keeps the object verdict, i.e. today's rendering.
      // [objectui#8674] `rowOps` (inside `rowCrudVerdicts`) is the third narrowing in this one
      // expression, and an INTERSECTION like the two around it: only
      // `false` removes, so a caller that passes no `rowOperations` —
      // every caller but the field designer today — reads exactly the
      // verdict this line carried before the prop existed.
      canEdit: rowVerdicts.canEdit,
      canDelete: rowVerdicts.canDelete,
      // [objectstack#34208] The record-grained verdicts above are asked only
      // once a row's actions are reached for — this is the one channel both
      // menus and the cell signal it through — and an item whose answer is
      // still on the wire shows inert rather than clickable.
      // objectstack#36911 — the same demand also asks the page's locks.
      onActionsDemand: demandRowActions,
      crudVerdictPending: recordVerdict.pending
        ? {
            edit: recordVerdict(rowRecordId(row), 'update') === undefined,
            delete: recordVerdict(rowRecordId(row), 'delete') === undefined,
          }
        : undefined,
      editPredicates,
      deletePredicates,
      onOpen,
      onEdit,
      onDelete,
      onAction: (action, r) => {
        void executeAction({ type: action, params: { record: r } }).then(res => {
          // A successful row action typically mutated this record; refresh
          // so the grid reflects the server state (same rationale as bulk).
          if (res?.success) setRefreshKey(k => k + 1);
        });
      },
      onActionDef: (def, r) => {
        // Dispatch schema-driven row action through the runner. We forward
        // the full action def so type/target/recordIdParam/bodyShape/etc.
        // route correctly, attach the row record under `_rowRecord` for the
        // apiHandler row-id injection, and surface raw `params` as
        // `actionParams` so the runner shows the param dialog when present.
        const { params: rawParams, ...rest } = def;
        const dispatch: any = { ...rest };
        if (Array.isArray(rawParams) && rawParams.length > 0) {
          dispatch.actionParams = rawParams;
        }
        dispatch.params = { _rowRecord: r };
        // The runner's record is the page's, if any: the page a modal opens is
        // told the row (objectstack#45410).
        const stated = statedActionRecord(dispatch, objectName, r);
        void (stated ? executeAction(dispatch, stated) : executeAction(dispatch)).then(res => {
          if (res?.success) setRefreshKey(k => k + 1);
        });
      },
    };
  };

  const actionsColumn = !drawActionsColumn
    ? undefined
    : rowActionsPlacement === 'overlay'
      ? {
          // The label stays for assistive technology; the header cell hides it
          // from view (`ROW_ACTIONS_OVERLAY_HEADER_CLASSES`).
          header: t('grid.actions'),
          accessorKey: '_actions',
          // Sized to its content, which is positioned out of flow: no width.
          fitContent: true,
          pinned: 'right',
          className: ROW_ACTIONS_OVERLAY_HEADER_CLASSES,
          cellClassName: ROW_ACTIONS_OVERLAY_CELL_CLASSES,
          cell: (_value: any, row: any) => <RowActionsOverlay {...rowActionMenuProps(row)} />,
          sortable: false,
        }
      : {
          header: t('grid.actions'),
          accessorKey: '_actions',
          // Size to the buttons it holds (never the 80px char-estimate floor) and
          // don't clip — otherwise multiple inline actions (e.g. Open + Upgrade)
          // overflow the fixed-width cell and the leftmost button gets cut off.
          fitContent: true,
          align: 'right',
          // Stick to the end edge so the actions stay reachable when a wide table
          // scrolls horizontally (otherwise the last column sits past the scroll
          // extent and is hidden). Excluded from the frozen-column decision below so
          // this auto-pin doesn't cancel the default left-freeze of the first column.
          pinned: 'right',
          cell: (_value: any, row: any) => <RowActionMenu {...rowActionMenuProps(row)} />,
          sortable: false,
        };
  const columnsWithActions = actionsColumn ? [...persistedColumns, actionsColumn] : persistedColumns;

  // --- Pinned column reordering ---
  // Reorder: pinned:'left' first, unpinned middle, pinned:'right' last
  const pinnedLeftCols = columnsWithActions.filter((c: any) => c.pinned === 'left');
  const pinnedRightCols = columnsWithActions.filter((c: any) => c.pinned === 'right');
  const unpinnedCols = columnsWithActions.filter((c: any) => !c.pinned);
  const hasPinnedColumns = pinnedLeftCols.length > 0 || pinnedRightCols.length > 0;
  // Both carry the shared seam shadow (objectui#12708): inside the grouped
  // grid's one scroller (a `seam="pinned"` overflow box) a right-pinned cell
  // draws it on its own start edge while columns remain past it. Outside
  // such a box it stays invisible, and `data-table` places its own.
  const rightPinnedClasses = `sticky end-0 z-10 bg-background border-s border-border ${PINNED_RIGHT_SEAM_SHADOW_CLASSES}`;
  // A body cell also layers the row's `--os-row-tint` (set by `useRowColor`)
  // over its opaque `bg-background`, so a tinted row's colour reaches its
  // right-pinned cells while they stay opaque over the content scrolling
  // beneath them (objectui#12375). The same literal as `data-table`'s
  // `STICKY_ROW_TINT` for its frozen cells; an untinted row resolves it to
  // nothing.
  const rightPinnedCellClasses =
    `sticky end-0 z-10 bg-background bg-[image:linear-gradient(var(--os-row-tint,transparent),var(--os-row-tint,transparent))] border-s border-border ${PINNED_RIGHT_SEAM_SHADOW_CLASSES}`;
  // The `_actions` column is auto-pinned right (above), so it must be excluded
  // from the frozen-column decision — otherwise every list with row actions
  // would trip `hasPinnedColumns` and lose the implicit left-freeze of its
  // first column. Only USER-declared pins should drive freezing.
  const userLeftPinnedCount = pinnedLeftCols.filter((c: any) => c.accessorKey !== '_actions').length;
  const hasUserPinnedColumns =
    userLeftPinnedCount > 0 || pinnedRightCols.some((c: any) => c.accessorKey !== '_actions');

  return {
    // objectstack#28434 — the row context menu reads the cell's own props,
    // whether this table offers row actions at all (a face-level answer), and
    // the cell's own "does this row offer anything" verdict.
    rowActionMenuProps,
    tableOffersRowActions: hasActions || hasRowActions,
    rowOffersAction: (row: any): boolean => (hasActions || hasRowActions) && rowOffersAction(row),
    columnsWithActions, hasActions, hasPinnedColumns, hasUserPinnedColumns, pinnedLeftCols,
    pinnedRightCols, unpinnedCols, rightPinnedClasses, rightPinnedCellClasses, userLeftPinnedCount,
    /**
     * objectstack#40009 — the overlay placement's column, which carries its
     * own classes: `ObjectGrid` draws it as it is, without the right-pinned
     * column's padding, edge rule and seam shadow.
     */
    overlayActionsColumn: rowActionsPlacement === 'overlay' ? actionsColumn : undefined,
  };
}
