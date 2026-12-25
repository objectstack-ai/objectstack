/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import {
  DisabledReasonMenuLabel,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  LazyIcon,
  menuItemReasonAria,
  toKebabIconName,
} from '@object-ui/components';
import { ClipboardPaste, Copy, Eraser, ExternalLink, History, PanelRightOpen, Trash2, X } from 'lucide-react';
import type { BulkActionDef } from '@object-ui/types';
import { useObjectTranslation } from '@object-ui/react';
import {
  RowActionMenuItems,
  formatActionLabel,
  useRowActionPlan,
  type RowActionMenuProps,
} from './RowActionMenu';
import type { RecordCrudVerdicts } from '../hooks/useRecordCrudVerdicts';
import { orderSelectionMenuItems, useBulkActionDisabled, useBulkActionItems, type OrderedBulkItem } from './BulkActionBar';
import { BULK_SELECT_ALL_MATCHING_CAP, exceedsBulkSelectAllMatchingCap } from '../bulkSelectAllMatchingCap';

/**
 * The items of a list row's context menu (objectstack#28434) — the second way
 * to reach what the row's "⋮" cell offers. `data-table` owns the menu itself
 * (where it opens, Esc, focus, the cases that keep the browser's menu); this
 * file draws what goes in it, from the same resolvers as the "⋮" cell and the
 * bulk action bar, so neither menu can offer what the other does not honour.
 */

const CONTEXT_MENU_FALLBACKS: Record<string, string> = {
  'table.open': 'Open',
  'detail.openInNewTab': 'Open in new tab',
  'detail.fieldHistory': 'Change history',
  'table.copyCell': 'Copy',
  'table.pasteCell': 'Paste',
  'table.clearCell': 'Clear',
};

function useContextMenuTranslation() {
  const { t } = useObjectTranslation();
  return (key: string, options?: { count?: number; cap?: number; total?: number; defaultValue?: string }): string => {
    const v = String(options ? t(key, options) : t(key));
    return v === key ? (CONTEXT_MENU_FALLBACKS[key] ?? key) : v;
  };
}

/**
 * What the table does with the data cell the menu opened on
 * (objectstack#36289): the `cell` member of `renderRowContextMenu`'s context.
 * An absent action is one the table refuses on this cell.
 */
export interface RowContextMenuCell {
  copy?: () => void;
  paste?: () => void;
  clear?: () => void;
  /**
   * Whether the field's type takes pasted text at all; `false` draws Paste
   * unavailable even where the cell may be edited.
   */
  pasteable: boolean;
}

/**
 * ONE row's context menu, in two sections (objectstack#36289). Above, when
 * the menu opened on a data cell: that cell's Copy, Paste, Clear and Change
 * history, each drawn unavailable (or, for Change history, left out) where
 * the cell refuses it. Below, the row's: Open, Open in new tab, then every
 * action the row's cell offers — the "⋮" items and the inline primaries the
 * cell's width budget keeps out of the "⋮". Same resolver
 * ({@link useRowActionPlan}), same items ({@link RowActionMenuItems}), same
 * handlers (so the same confirm dialogs); the only input read differently is
 * the inline budget, `0` here.
 */
export const RowContextMenuItems: React.FC<{
  /** Exactly the props the row's "⋮" cell renders with. */
  menu: RowActionMenuProps;
  /** Open the record the way a click on the row does. Absent ⇒ no Open item. */
  onOpen?: () => void;
  /** The record URL the row links to. Absent ⇒ no Open in new tab item. */
  newTabHref?: string | null;
  /**
   * Open the change history of the field whose cell the menu opened on
   * (objectstack#36290), at the point the item was chosen. Absent ⇒ no
   * Change history item.
   */
  onFieldHistory?: (at: { x: number; y: number }) => void;
  /** The data cell the menu opened on. Absent ⇒ no Copy, Paste or Clear item. */
  cell?: RowContextMenuCell;
}> = ({ menu, onOpen, newTabHref, onFieldHistory, cell }) => {
  const t = useContextMenuTranslation();
  const plan = useRowActionPlan(menu, 0);
  const hasOpen = !!onOpen || !!newTabHref;
  const hasCellSection = !!cell || !!onFieldHistory;
  const hasRowSection = hasOpen || plan.menuCount > 0;
  return (
    <>
      {cell && (
        <>
          <DropdownMenuItem disabled={!cell.copy} onClick={() => cell.copy?.()} data-testid="row-context-cell-copy">
            <Copy className="me-2 h-4 w-4" />
            {t('table.copyCell')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!cell.paste || !cell.pasteable}
            onClick={() => cell.paste?.()}
            data-testid="row-context-cell-paste"
          >
            <ClipboardPaste className="me-2 h-4 w-4" />
            {t('table.pasteCell')}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!cell.clear} onClick={() => cell.clear?.()} data-testid="row-context-cell-clear">
            <Eraser className="me-2 h-4 w-4" />
            {t('table.clearCell')}
          </DropdownMenuItem>
        </>
      )}
      {onFieldHistory && (
        <DropdownMenuItem
          onClick={(e) => {
            // A pointer click opens the card where it was; the keyboard has no
            // pointer, so the card opens at the item.
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const pointer = e.clientX !== 0 || e.clientY !== 0;
            onFieldHistory(pointer ? { x: e.clientX, y: e.clientY } : { x: rect.left, y: rect.top });
          }}
          data-testid="row-context-field-history"
        >
          <History className="me-2 h-4 w-4" />
          {t('detail.fieldHistory')}
        </DropdownMenuItem>
      )}
      {hasCellSection && hasRowSection && <DropdownMenuSeparator data-testid="row-context-cell-separator" />}
      {onOpen && (
        <DropdownMenuItem onClick={() => onOpen()} data-testid="row-context-open">
          <PanelRightOpen className="me-2 h-4 w-4" />
          {t('table.open')}
        </DropdownMenuItem>
      )}
      {newTabHref && (
        <DropdownMenuItem asChild data-testid="row-context-open-new-tab">
          <a href={newTabHref} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="me-2 h-4 w-4" />
            {t('detail.openInNewTab')}
          </a>
        </DropdownMenuItem>
      )}
      {hasOpen && plan.menuCount > 0 && <DropdownMenuSeparator />}
      <RowActionMenuItems plan={plan} props={menu} />
    </>
  );
};

/** One rich bulk action as a menu item, off where its button is off (objectstack#44500). */
const SelectionDefMenuItem: React.FC<{
  def: BulkActionDef;
  destructive: boolean;
  selectedRows: any[];
  objectFields?: unknown;
  onActionDef?: (def: BulkActionDef, selectedRows: any[]) => void;
}> = ({ def, destructive, selectedRows, objectFields, onActionDef }) => {
  const { isDisabled, disabledReason } = useBulkActionDisabled(def, selectedRows, objectFields);
  const label = def.label ?? formatActionLabel(def.name);
  return (
    <DropdownMenuItem
      disabled={isDisabled}
      onClick={() => { if (!isDisabled) onActionDef?.(def, selectedRows); }}
      data-testid={`row-context-bulk-${def.name}`}
      {...menuItemReasonAria(disabledReason)}
      className={destructive ? 'text-destructive focus:text-destructive' : undefined}
    >
      {def.icon ? (
        <LazyIcon name={toKebabIconName(def.icon)} className="me-2 h-4 w-4" />
      ) : destructive ? (
        <Trash2 className="me-2 h-4 w-4" />
      ) : null}
      {disabledReason ? <DisabledReasonMenuLabel reason={disabledReason}>{label}</DisabledReasonMenuLabel> : label}
    </DropdownMenuItem>
  );
};

/**
 * A selection's actions as menu items, in {@link orderSelectionMenuItems}'s
 * order (objectstack#35554): the destructive entries close the list, after a
 * separator, in the danger colour — the order one row's menu has. Read by the
 * selection's context menu and by the page bar's "⋮".
 */
export const SelectionActionMenuEntries: React.FC<{
  entries: OrderedBulkItem[];
  selectedRows: any[];
  objectFields?: unknown;
  onAction?: (action: string, selectedRows: any[]) => void;
  onActionDef?: (def: BulkActionDef, selectedRows: any[]) => void;
}> = ({ entries, selectedRows, objectFields, onAction, onActionDef }) => (
  <>
    {entries.map((entry, index) => (
      <React.Fragment key={entry.key}>
        {entry.destructive && index > 0 && !entries[index - 1].destructive && (
          <DropdownMenuSeparator data-testid="row-context-destructive-separator" />
        )}
        {entry.kind === 'def' ? (
          <SelectionDefMenuItem
            def={entry.def}
            destructive={entry.destructive}
            selectedRows={selectedRows}
            objectFields={objectFields}
            onActionDef={onActionDef}
          />
        ) : (
          <DropdownMenuItem
            onClick={() => onAction?.(entry.legacy.name, selectedRows)}
            data-testid={`row-context-bulk-${entry.legacy.name}`}
            className={entry.destructive ? 'text-destructive focus:text-destructive' : undefined}
          >
            {entry.destructive && <Trash2 className="me-2 h-4 w-4" />}
            {entry.legacy.label}
          </DropdownMenuItem>
        )}
      </React.Fragment>
    ))}
  </>
);

/**
 * The context menu of a row inside a selection of two or more: the selection's
 * count, the bulk actions {@link useBulkActionItems} offers it — the bar's own
 * resolver, so the same items and gates as `BulkActionBar` — and Clear, as the
 * bar has. Never a single-record action: a selection is a bulk act.
 */
export const SelectionContextMenuItems: React.FC<{
  selectedRows: any[];
  actions: string[];
  actionDefs?: BulkActionDef[];
  objectFields?: unknown;
  /** The grid's per-record edit answers, as the bar takes them (`BulkActionBarProps.recordVerdicts`). */
  recordVerdicts?: RecordCrudVerdicts;
  allMatchingSelected?: boolean;
  totalMatching?: number;
  onAction?: (action: string, selectedRows: any[]) => void;
  onActionDef?: (def: BulkActionDef, selectedRows: any[]) => void;
  onClearSelection?: () => void;
}> = ({
  selectedRows,
  actions,
  actionDefs,
  objectFields,
  recordVerdicts,
  allMatchingSelected,
  totalMatching,
  onAction,
  onActionDef,
  onClearSelection,
}) => {
  const t = useContextMenuTranslation();
  const items = useBulkActionItems({ selectedRows, actions, actionDefs, objectFields, recordVerdicts, allMatchingSelected });
  const hasActions = items.defs.length > 0 || items.legacy.length > 0;
  const ordered = orderSelectionMenuItems(items);
  return (
    <>
      <DropdownMenuLabel className="text-xs font-medium tabular-nums text-muted-foreground" data-testid="row-context-selection-count">
        {allMatchingSelected
          ? exceedsBulkSelectAllMatchingCap(totalMatching)
            ? t('grid.bulkSelectedAllMatchesCapped', {
                cap: BULK_SELECT_ALL_MATCHING_CAP,
                total: totalMatching,
                defaultValue: '{{cap}} selected (of {{total}} matches)',
              })
            : t('grid.bulkSelectedAllMatches', { count: totalMatching, defaultValue: '{{count}} selected (all matches)' })
          : t('grid.bulkSelected', { count: selectedRows.length, defaultValue: '{{count}} selected' })}
      </DropdownMenuLabel>
      {hasActions && <DropdownMenuSeparator />}
      <SelectionActionMenuEntries
        entries={ordered}
        selectedRows={selectedRows}
        objectFields={objectFields}
        onAction={onAction}
        onActionDef={onActionDef}
      />
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => onClearSelection?.()} data-testid="row-context-clear-selection">
        <X className="me-2 h-4 w-4" />
        {t('grid.bulkClear', { defaultValue: 'Clear' })}
      </DropdownMenuItem>
    </>
  );
};
