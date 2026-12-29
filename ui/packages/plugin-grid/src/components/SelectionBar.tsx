/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useReportDrawnHeaderActions,
  useReportListSelection,
  type RecordHeaderDrawnActions,
} from '@object-ui/components';
import { Edit, MoreHorizontal, Trash2, X } from 'lucide-react';
import type { BulkActionDef } from '@object-ui/types';
import { useObjectTranslation } from '@object-ui/react';
import {
  RowActionInlineButton,
  RowActionMenuItems,
  formatActionLabel,
  useBuiltinRowActionDisabled,
  useRowActionDisabled,
  useRowActionPlan,
  type RowActionDef,
  type RowActionMenuPlan,
  type RowActionMenuProps,
} from './RowActionMenu';
import {
  BulkActionButton,
  CHANGE_OWNER_BULK_ACTION,
  MOVE_COMPANY_BULK_ACTION,
  orderSelectionMenuItems,
  useBulkActionDisabled,
  useBulkActionItems,
  type BulkRecordVerdicts,
  type OrderedBulkItem,
} from './BulkActionBar';
import { SelectionActionMenuEntries } from './RowContextMenu';
import { useIsListPageGrid } from '../listPageScope';
import { BULK_SELECT_ALL_MATCHING_CAP, exceedsBulkSelectAllMatchingCap } from '../bulkSelectAllMatchingCap';

/**
 * objectstack#35678 — how many of a selection's actions the selection bar
 * draws as labelled buttons; the rest are behind its More. When a selection
 * offers no more than this many, all of them are buttons (Delete included), so
 * a lone action is never hidden behind More.
 */
export const SELECTION_EXPOSED_ACTIONS = 3;

/**
 * A built-in bulk action the host runs, offered on one selected record too: a
 * record's row menu has none of its own (Change Owner, objectstack#40303; Move
 * to Another Company, objectstack#44086).
 */
export interface HostAction {
  key: 'changeOwner' | 'moveCompany';
  /** Its reserved name in the selection bar. */
  name: string;
  label: string;
  run: () => void;
}

/** One of ONE record's actions, in the order its row menu lists them. */
export type SingleRecordEntry =
  | { kind: 'def'; key: string; def: RowActionDef }
  | { kind: 'edit'; key: 'edit' }
  | { kind: 'legacy'; key: string; name: string }
  | { kind: 'host'; key: HostAction['key'] }
  | { kind: 'delete'; key: 'delete' };

/**
 * ONE record's actions as one list: the declared `record_row` actions (primaries
 * first), the built-in Edit, the legacy names, and Delete last — the order its
 * row menu draws them.
 */
export function singleRecordEntries(plan: RowActionMenuPlan, hostActions: readonly HostAction[] = []): SingleRecordEntry[] {
  return [
    ...[...plan.inline, ...plan.custom].map((def) => ({ kind: 'def' as const, key: `def:${def.name}`, def })),
    ...(plan.edit ? [{ kind: 'edit' as const, key: 'edit' as const }] : []),
    ...plan.legacy.map((name) => ({ kind: 'legacy' as const, key: `legacy:${name}`, name })),
    ...hostActions.map(({ key }) => ({ kind: 'host' as const, key })),
    ...(plan.remove ? [{ kind: 'delete' as const, key: 'delete' as const }] : []),
  ];
}

/**
 * Which entries the bar draws as buttons. A selection offering at most
 * `budget` entries gets all of them; otherwise the first `budget` of the
 * entries `exposable` admits (never Delete), in order. `fit` then caps the
 * count to what the bar's width holds; what is not exposed stays behind More,
 * in the menu's own order.
 */
export function planExposedEntries<E extends { key: string }>(
  all: E[],
  exposable: (entry: E) => boolean,
  budget: number,
  fit: number = budget,
): { exposed: E[]; rest: E[] } {
  const chosen = all.length <= budget ? all : all.filter(exposable).slice(0, budget);
  const exposed = chosen.slice(0, Math.max(0, fit));
  const shown = new Set(exposed.map((entry) => entry.key));
  return { exposed, rest: all.filter((entry) => !shown.has(entry.key)) };
}

/**
 * [objectstack#36496] The bar's buttons when the object's
 * `actionLayout.selection` names them: the offered entries whose def `pinned`
 * names, in pin order, capped by `fit`; everything else, the built-in Delete
 * and Change Owner included, stays behind More in the bar's order. A pinned
 * name the selection does not offer (hidden by its `visible` or its
 * permissions) leaves its button out, and no other entry takes its place.
 */
export function planPinnedEntries<E extends { key: string; def?: { name?: unknown } }>(
  all: E[],
  pinned: readonly string[],
  fit: number,
): { exposed: E[]; rest: E[] } {
  const chosen = pinned
    .map((name) => all.find((entry) => entry.def?.name === name))
    .filter((entry): entry is E => !!entry)
    .filter((entry, i, list) => list.indexOf(entry) === i);
  const exposed = chosen.slice(0, Math.max(0, fit));
  const shown = new Set(exposed.map((entry) => entry.key));
  return { exposed, rest: all.filter((entry) => !shown.has(entry.key)) };
}

/** The row menu plan of the entries left behind More. */
function restPlan(plan: RowActionMenuPlan, rest: SingleRecordEntry[]): RowActionMenuPlan {
  const custom = rest.flatMap((entry) => (entry.kind === 'def' ? [entry.def] : []));
  const legacy = rest.flatMap((entry) => (entry.kind === 'legacy' ? [entry.name] : []));
  const edit = rest.some((entry) => entry.kind === 'edit');
  const remove = rest.some((entry) => entry.kind === 'delete');
  return {
    ...plan,
    inline: [],
    custom,
    legacy,
    edit,
    remove,
    menuCount: (edit ? 1 : 0) + (remove ? 1 : 0) + custom.length + legacy.length,
  };
}

const BUTTON_CLASS = 'h-8 shrink-0 gap-1.5';

/** A built-in row action (Edit or Delete) as a bar button, under the same gates as its menu item. */
const BuiltinButton: React.FC<{ menu: RowActionMenuProps; kind: 'edit' | 'delete'; label: string }> = ({
  menu, kind, label,
}) => {
  const predicates = kind === 'edit' ? menu.editPredicates : menu.deletePredicates;
  const { disabled } = useBuiltinRowActionDisabled(kind, predicates, menu.row, menu.objectFields, !!menu.crudVerdictPending?.[kind]);
  const Icon = kind === 'edit' ? Edit : Trash2;
  return (
    <Button
      variant={kind === 'delete' ? 'destructive' : 'outline'}
      size="sm"
      className={BUTTON_CLASS}
      disabled={disabled}
      onClick={() => (kind === 'edit' ? menu.onEdit?.(menu.row) : menu.onDelete?.(menu.row))}
      data-testid={`selection-action-${kind}`}
    >
      <Icon className="h-4 w-4" />
      {label}
    </Button>
  );
};

/**
 * objectstack#43809 — what the bar draws, told to the command palette: the
 * bar's own order, labels, icons and handlers, More included. A component per
 * entry of ONE record, because each entry's `disabled` is read by a hook, the
 * one its button and its menu item read.
 */
interface ReportProps<K extends SingleRecordEntry['kind']> {
  entry: Extract<SingleRecordEntry, { kind: K }>;
  menu: RowActionMenuProps;
  sink: RecordHeaderDrawnActions;
  order: number;
}

const ReportRowAction: React.FC<ReportProps<'def'>> = ({ entry: { key, def }, menu, sink, order }) => {
  const { isDisabled, disabledReason } = useRowActionDisabled(def, menu.row, menu.objectFields);
  useReportDrawnHeaderActions(sink, [{
    key,
    label: def.label ?? formatActionLabel(def.name),
    icon: def.icon,
    destructive: def.variant === 'danger',
    disabled: isDisabled,
    disabledReason: disabledReason?.text,
    run: () => { if (!isDisabled) menu.onActionDef?.(def, menu.row); },
  }], order);
  return null;
};

const ReportBuiltinAction: React.FC<ReportProps<'edit' | 'delete'> & { label: string }> = ({
  entry: { key, kind }, menu, sink, order, label,
}) => {
  const { disabled, disabledReason } = useBuiltinRowActionDisabled(
    kind,
    kind === 'edit' ? menu.editPredicates : menu.deletePredicates,
    menu.row,
    menu.objectFields,
    !!menu.crudVerdictPending?.[kind],
  );
  useReportDrawnHeaderActions(sink, [{
    key,
    label,
    icon: kind === 'edit' ? 'square-pen' : DELETE_ICON,
    destructive: kind === 'delete',
    disabled,
    disabledReason: disabledReason?.text,
    run: () => {
      if (disabled) return;
      if (kind === 'edit') menu.onEdit?.(menu.row);
      else menu.onDelete?.(menu.row);
    },
  }], order);
  return null;
};

/** A legacy name or Change Owner: no predicate, so never off. */
const ReportPlainAction: React.FC<{
  id: string; label: string; destructive?: boolean; run: () => void; sink: RecordHeaderDrawnActions; order: number;
}> = ({
  id, label, destructive, run, sink, order,
}) => {
  useReportDrawnHeaderActions(sink, [{
    key: id, label, disabled: false, run, ...(destructive === undefined ? {} : { destructive, icon: destructive ? DELETE_ICON : undefined }),
  }], order);
  return null;
};

/** One rich bulk action of a selection, off where its button is off (objectstack#44500). */
const ReportBulkAction: React.FC<{
  entry: Extract<OrderedBulkItem, { kind: 'def' }>;
  selectedRows: any[];
  objectFields?: unknown;
  onActionDef?: (def: BulkActionDef, selectedRows: any[]) => void;
  sink: RecordHeaderDrawnActions;
  order: number;
}> = ({ entry: { key, def, destructive }, selectedRows, objectFields, onActionDef, sink, order }) => {
  const { isDisabled, disabledReason } = useBulkActionDisabled(def, selectedRows, objectFields);
  useReportDrawnHeaderActions(sink, [{
    key,
    label: def.label ?? formatActionLabel(def.name),
    icon: def.icon || (destructive ? DELETE_ICON : undefined),
    destructive,
    disabled: isDisabled,
    disabledReason: disabledReason?.text,
    run: () => { if (!isDisabled) onActionDef?.(def, selectedRows); },
  }], order);
  return null;
};

/** The Lucide name of the glyph a destructive entry with no icon of its own draws. */
const DELETE_ICON = 'trash-2';

/** Where More draws an entry of ONE record: Change Owner, then its row menu's order. */
const MORE_RANK: Record<SingleRecordEntry['kind'], number> = { host: 0, edit: 1, def: 2, legacy: 3, delete: 4 };

/** The bar's More: a labelled button opening the actions that are not exposed. */
const MoreMenu: React.FC<{ label: string; children: React.ReactNode; onOpen?: () => void }> = ({ label, children, onOpen }) => (
  <DropdownMenu onOpenChange={(open) => { if (open) onOpen?.(); }}>
    <DropdownMenuTrigger asChild>
      <Button
        variant="ghost"
        size="sm"
        className={BUTTON_CLASS}
        data-testid="selection-actions-more"
      >
        <MoreHorizontal className="h-4 w-4" />
        {label}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" side="top">{children}</DropdownMenuContent>
  </DropdownMenu>
);

const Divider: React.FC = () => <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" />;

/** One selected record: its own actions, exactly as its row menu resolves them. */
const SingleRecordActions: React.FC<{
  menu: RowActionMenuProps;
  fit: number;
  onCount: (n: number) => void;
  /** The bulk actions the host runs, each on the one selected row; those the bar does not offer are absent. */
  hostActions: readonly HostAction[];
  /** Where the drawn actions are reported (objectstack#43809); absent off a list page. */
  sink?: RecordHeaderDrawnActions;
}> = ({
  menu, fit, onCount, hostActions, sink,
}) => {
  const { t } = useObjectTranslation();
  const plan = useRowActionPlan(menu, 0);
  const all = singleRecordEntries(plan, hostActions);
  const { exposed, rest } = planExposedEntries(
    all,
    // Over the budget, only declared actions and Edit become buttons: a legacy
    // `rowActions` name has no declared label (the menu title-cases its id),
    // so it stays in 「更多」 with Delete.
    (entry) => entry.kind === 'def' || entry.kind === 'edit' || entry.kind === 'host',
    SELECTION_EXPOSED_ACTIONS,
    fit,
  );
  const { onActionsDemand } = menu;
  React.useEffect(() => {
    onActionsDemand?.();
  }, [onActionsDemand]);
  const chosenCount = Math.min(all.length, SELECTION_EXPOSED_ACTIONS);
  React.useLayoutEffect(() => onCount(chosenCount), [chosenCount, onCount]);
  if (all.length === 0) return null;
  const rest_ = restPlan(plan, rest);
  const hostActionOf = (key: HostAction['key']) => hostActions.find((action) => action.key === key)!;
  const hostActionsInMore = hostActions.filter(({ key }) => rest.some((entry) => entry.key === key));
  const editLabel = t('grid.edit', { defaultValue: 'Edit' });
  const deleteLabel = t('grid.delete', { defaultValue: 'Delete' });
  const drawn = [...exposed, ...[...rest].sort((a, b) => MORE_RANK[a.kind] - MORE_RANK[b.kind])];
  return (
    <>
      <Divider />
      {sink && drawn.map((entry, order) => {
        switch (entry.kind) {
          case 'def':
            return <ReportRowAction key={entry.key} entry={entry} menu={menu} sink={sink} order={order} />;
          case 'edit':
            return <ReportBuiltinAction key={entry.key} entry={entry} menu={menu} sink={sink} order={order} label={editLabel} />;
          case 'delete':
            return <ReportBuiltinAction key={entry.key} entry={entry} menu={menu} sink={sink} order={order} label={deleteLabel} />;
          case 'host': {
            const { label, run } = hostActionOf(entry.key);
            return <ReportPlainAction key={entry.key} id={entry.key} label={label} run={run} sink={sink} order={order} />;
          }
          default:
            return (
              <ReportPlainAction
                key={entry.key}
                id={entry.key}
                label={formatActionLabel(entry.name)}
                run={() => menu.onAction?.(entry.name, menu.row)}
                sink={sink}
                order={order}
              />
            );
        }
      })}
      {exposed.map((entry) => {
        switch (entry.kind) {
          case 'def':
            return (
              <RowActionInlineButton
                key={entry.key}
                def={entry.def}
                row={menu.row}
                objectFields={menu.objectFields}
                onActionDef={menu.onActionDef}
                buttonVariant="outline"
                buttonClassName={BUTTON_CLASS}
              />
            );
          case 'edit':
            return <BuiltinButton key={entry.key} menu={menu} kind="edit" label={editLabel} />;
          case 'delete':
            return <BuiltinButton key={entry.key} menu={menu} kind="delete" label={deleteLabel} />;
          case 'host': {
            const { name, label, run } = hostActionOf(entry.key);
            return (
              <Button
                key={entry.key}
                variant="outline"
                size="sm"
                className={BUTTON_CLASS}
                onClick={run}
                data-testid={`selection-action-${name}`}
              >
                {label}
              </Button>
            );
          }
          default:
            return (
              <Button
                key={entry.key}
                variant="outline"
                size="sm"
                className={BUTTON_CLASS}
                onClick={() => menu.onAction?.(entry.name, menu.row)}
                data-testid={`selection-action-${entry.name}`}
              >
                {formatActionLabel(entry.name)}
              </Button>
            );
        }
      })}
      {(rest_.menuCount > 0 || hostActionsInMore.length > 0) && (
        <MoreMenu label={t('common.more', { defaultValue: 'More' })} onOpen={onActionsDemand}>
          {hostActionsInMore.map(({ key, name, label, run }) => (
            <DropdownMenuItem key={key} onClick={run} data-testid={`selection-menu-${name}`}>
              {label}
            </DropdownMenuItem>
          ))}
          {rest_.menuCount > 0 && <RowActionMenuItems plan={rest_} props={menu} />}
        </MoreMenu>
      )}
    </>
  );
};

/** Two or more selected records: the bulk actions. */
const BulkActions: React.FC<{
  selectedRows: any[];
  actions: string[];
  actionDefs?: BulkActionDef[];
  pinned?: readonly string[];
  objectFields?: unknown;
  recordVerdicts?: BulkRecordVerdicts;
  allMatchingSelected?: boolean;
  onAction?: (action: string, selectedRows: any[]) => void;
  onActionDef?: (def: BulkActionDef, selectedRows: any[]) => void;
  fit: number;
  onCount: (n: number) => void;
  /** Where the drawn actions are reported (objectstack#43809); absent off a list page. */
  sink?: RecordHeaderDrawnActions;
}> = ({ selectedRows, actions, actionDefs, pinned, objectFields, recordVerdicts, allMatchingSelected, onAction, onActionDef, fit, onCount, sink }) => {
  const { t } = useObjectTranslation();
  const items = useBulkActionItems({ selectedRows, actions, actionDefs, objectFields, recordVerdicts, allMatchingSelected });
  const ordered: OrderedBulkItem[] = orderSelectionMenuItems(items);
  const { exposed, rest } = pinned
    ? planPinnedEntries(ordered, pinned, fit)
    : planExposedEntries(ordered, (entry) => !entry.destructive, SELECTION_EXPOSED_ACTIONS, fit);
  const chosenCount = pinned
    ? planPinnedEntries(ordered, pinned, SELECTION_EXPOSED_ACTIONS).exposed.length
    : Math.min(ordered.length, SELECTION_EXPOSED_ACTIONS);
  React.useLayoutEffect(() => onCount(chosenCount), [chosenCount, onCount]);
  if (ordered.length === 0) return null;
  return (
    <>
      <Divider />
      {sink && [...exposed, ...rest].map((entry, order) =>
        entry.kind === 'def' ? (
          <ReportBulkAction
            key={entry.key}
            entry={entry}
            selectedRows={selectedRows}
            objectFields={objectFields}
            onActionDef={onActionDef}
            sink={sink}
            order={order}
          />
        ) : (
          <ReportPlainAction
            key={entry.key}
            id={entry.key}
            label={entry.legacy.label}
            destructive={entry.destructive}
            run={() => onAction?.(entry.legacy.name, selectedRows)}
            sink={sink}
            order={order}
          />
        ),
      )}
      {exposed.map((entry) =>
        entry.kind === 'def' ? (
          <BulkActionButton
            key={entry.key}
            def={entry.def}
            selectedRows={selectedRows}
            objectFields={objectFields}
            onActionDef={onActionDef}
          />
        ) : (
          <Button
            key={entry.key}
            variant={entry.destructive ? 'destructive' : 'outline'}
            size="sm"
            className={BUTTON_CLASS}
            onClick={() => onAction?.(entry.legacy.name, selectedRows)}
            data-testid={`bulk-action-${entry.legacy.name}`}
          >
            {entry.destructive && <Trash2 className="h-4 w-4" />}
            {entry.legacy.label}
          </Button>
        ),
      )}
      {rest.length > 0 && (
        <MoreMenu label={t('common.more', { defaultValue: 'More' })}>
          <SelectionActionMenuEntries
            entries={rest}
            selectedRows={selectedRows}
            objectFields={objectFields}
            onAction={onAction}
            onActionDef={onActionDef}
          />
        </MoreMenu>
      )}
    </>
  );
};

/** Is a key event's target a place where Esc belongs to the control itself? */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null;
}

/** An open layer (dialog, menu, listbox, popover) that does not hold `el`: Esc is that layer's. */
function anotherLayerIsOpen(el: HTMLElement | null): boolean {
  const layers = document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]',
  );
  for (const layer of Array.from(layers)) {
    if (!el || !layer.contains(el)) return true;
  }
  return false;
}

/**
 * objectstack#35678 — the selection bar's width holds this many exposed
 * actions: starts at `chosen`, gives one back to More while the bar's content
 * is wider than the bar, and starts over when the host's width changes. The
 * bar's own box is watched too, so a late change to what it measures (a font
 * or a stylesheet that arrives after it drew) is measured again.
 */
function useFittedCount(barRef: React.RefObject<HTMLDivElement | null>, chosen: number, key: string): number {
  const [fit, setFit] = React.useState(chosen);
  const [, remeasure] = React.useReducer((n: number) => n + 1, 0);
  React.useLayoutEffect(() => {
    setFit(chosen);
  }, [chosen, key]);
  React.useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar || fit <= 0) return;
    if (bar.scrollWidth > bar.clientWidth + 1) setFit((n) => Math.max(0, n - 1));
  });
  React.useEffect(() => {
    const bar = barRef.current;
    const host = bar?.parentElement;
    if (!bar || !host || typeof ResizeObserver === 'undefined') return undefined;
    let width = host.clientWidth;
    const observer = new ResizeObserver(() => {
      if (host.clientWidth !== width) {
        width = host.clientWidth;
        setFit(chosen);
      } else {
        remeasure();
      }
    });
    observer.observe(host);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [barRef, chosen]);
  return fit;
}

export interface BulkActionBarProps {
  /** Array of selected row records */
  selectedRows: any[];
  /**
   * Bulk/batch action identifiers (legacy string list) that resolved to no
   * declared action — dispatched by name for consumers that registered a
   * runner handler under it. Names that DID resolve arrive in `actionDefs`
   * instead (see `resolveBulkActions`), so the two lists never overlap.
   */
  actions: string[];
  /** Rich action definitions — authored inline or derived from the object. */
  actionDefs?: BulkActionDef[];
  /**
   * [objectstack#36496] The object's `actionLayout.selection.pinned`: the
   * names of the bar's buttons, in order, for two or more selected records.
   * Absent, the bar draws the first three of its order as buttons.
   */
  pinned?: readonly string[];
  /**
   * The object's field definitions (`objectSchema.fields`). Passed to each
   * def's per-record `visible` so a relation field is bound as the FOREIGN KEY
   * the server stores rather than the record `$expand` substituted for it — the
   * selected rows come straight off the grid's expanded fetch, where every
   * relational COLUMN is an object (see `toPredicateRecord`).
   */
  objectFields?: unknown;
  /**
   * objectstack#45546 — the grid's per-record edit answers, the ones its row
   * menu reads. A field update (`operation: 'update'`) is withheld when no
   * selected record may be edited. Absent, it is offered on every record.
   */
  recordVerdicts?: BulkRecordVerdicts;
  /** Callback when a legacy string-id bulk action button is clicked */
  onAction?: (action: string, selectedRows: any[]) => void;
  /** Callback when a rich-def bulk action button is clicked. */
  onActionDef?: (def: BulkActionDef, selectedRows: any[]) => void;
  /** Callback to clear selection (the bar's ×, and Esc). */
  onClearSelection?: () => void;
  /**
   * The props the ONE selected row's menu renders with. Present ⇒ a selection
   * of exactly one record offers that record's own actions (its row menu's),
   * not the bulk actions.
   */
  singleRowMenu?: RowActionMenuProps;
  /**
   * Cross-page selection — number of rows currently loaded on the page.
   * When `selectedRows.length === pageSize` and `totalMatching > pageSize`,
   * the bar offers to extend the selection across the entire match set.
   */
  pageSize?: number;
  /** Total matching record count from the most recent find. */
  totalMatching?: number;
  /** True when the user has opted into the cross-page selection. */
  allMatchingSelected?: boolean;
  /** Invoked when the user clicks "Select all N". */
  onSelectAllMatching?: () => void;
  /**
   * objectstack#35883 — the host's selection is open with nothing ticked yet
   * (a phone card list after 「Select」): the bar shows 「0 selected」 and its
   * 「×」, so the user can end it. Without it the bar draws nothing at 0.
   */
  open?: boolean;
}

/**
 * objectstack#35678 — the selection bar: while rows are selected, one small
 * bar floats at the bottom centre of the list it belongs to: 「已选 N 条」 and
 * ×, then the actions for what is selected (one record: its own actions; two
 * or more: the bulk actions), up to {@link SELECTION_EXPOSED_ACTIONS} as
 * labelled buttons and the rest behind More. With every loaded row selected
 * and more matching, it offers 「选择全部 N 条」. × and Esc clear the selection.
 *
 * The bar draws itself only; where it floats is its host's: the table keeps
 * room after its last row so nothing stays under it (`data-table`'s
 * `floatingBar`), and every other face of the grid floats it over the end of
 * its own scroller. Every grid draws this one bar — a list page, a record
 * page's child table, a record opened at the side, a table placed on a page.
 */
export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  selectedRows,
  actions,
  actionDefs,
  pinned,
  objectFields,
  recordVerdicts,
  onAction,
  onActionDef,
  onClearSelection,
  singleRowMenu,
  pageSize,
  totalMatching,
  allMatchingSelected,
  onSelectAllMatching,
  open = false,
}) => {
  const { t } = useObjectTranslation();
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const [bar, setBar] = React.useState<HTMLDivElement | null>(null);
  const attachBar = React.useCallback((el: HTMLDivElement | null) => {
    barRef.current = el;
    setBar(el);
  }, []);
  const [chosen, setChosen] = React.useState(SELECTION_EXPOSED_ACTIONS);
  const count = selectedRows.length;
  const single = count === 1 && !allMatchingSelected && !!singleRowMenu;
  const fit = useFittedCount(barRef, chosen, `${single ? 'one' : 'many'}:${count}`);
  const overCap = exceedsBulkSelectAllMatchingCap(totalMatching);
  // objectstack#43809 — a list page's selection is offered in the command
  // palette too. The number is the one the bar states: what an action runs on.
  const onListPage = useIsListPageGrid(bar);
  const runsOn = allMatchingSelected ? (overCap ? BULK_SELECT_ALL_MATCHING_CAP : totalMatching ?? count) : count;
  const sink = useReportListSelection(onListPage && count > 0 ? runsOn : null);

  React.useEffect(() => {
    if (!onClearSelection || (count === 0 && !open)) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (isEditableTarget(event.target) || anotherLayerIsOpen(barRef.current)) return;
      onClearSelection();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClearSelection, count, open]);

  if (count === 0 && !open) return null;

  const offerAll =
    !allMatchingSelected
    && !!onSelectAllMatching
    && typeof totalMatching === 'number'
    && typeof pageSize === 'number'
    && pageSize > 0
    && count >= pageSize
    && totalMatching > pageSize;

  const hostActions: HostAction[] = !onAction ? [] : [
    { key: 'changeOwner' as const, name: CHANGE_OWNER_BULK_ACTION, label: t('grid.changeOwner', { defaultValue: 'Change Owner' }) },
    { key: 'moveCompany' as const, name: MOVE_COMPANY_BULK_ACTION, label: t('grid.moveCompany', { defaultValue: 'Move to Another Company' }) },
  ]
    .filter(({ name }) => actions.includes(name))
    .map((action) => ({ ...action, run: () => onAction(action.name, selectedRows) }));

  return (
    <div
      ref={attachBar}
      className="pointer-events-auto flex h-11 max-w-full items-center gap-1 overflow-hidden whitespace-nowrap rounded-xl border border-border bg-popover ps-3 pe-1.5 text-popover-foreground shadow-lg dark:border-foreground/20 dark:shadow-black/60 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200"
      role="region"
      aria-label={t('grid.bulkActions', { defaultValue: 'Bulk actions' })}
      data-testid="bulk-actions-bar"
    >
      <span
        className="shrink-0 text-xs font-medium tabular-nums"
        // objectstack#28552 — the whole sentence, cap named, where the chip is short.
        title={allMatchingSelected
          ? overCap
            ? t('grid.bulkAllMatchingSelectedCapped', {
                cap: BULK_SELECT_ALL_MATCHING_CAP,
                total: totalMatching,
                defaultValue: 'Only the first {{cap}} of {{total}} matching records will be processed.',
              })
            : t('grid.bulkAllMatchingSelected', { count: totalMatching, defaultValue: 'All {{count}} matching records are selected.' })
          : undefined}
        data-testid="bulk-selection-count"
      >
        {allMatchingSelected
          ? overCap
            ? t('grid.bulkSelectedAllMatchesCapped', {
                cap: BULK_SELECT_ALL_MATCHING_CAP,
                total: totalMatching,
                defaultValue: '{{cap}} selected (of {{total}} matches)',
              })
            : t('grid.bulkSelectedAllMatches', { count: totalMatching, defaultValue: '{{count}} selected (all matches)' })
          : t('grid.selectedCount', { count, defaultValue: '{{count}} selected' })}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 shrink-0 text-muted-foreground"
        onClick={onClearSelection}
        aria-label={t('grid.bulkClear', { defaultValue: 'Clear' })}
        title={t('grid.bulkClear', { defaultValue: 'Clear' })}
        data-testid="bulk-selection-clear"
      >
        <X className="h-4 w-4" />
      </Button>
      {offerAll && (
        <button
          type="button"
          className="shrink-0 rounded px-1.5 text-sm font-medium text-primary underline-offset-2 hover:underline"
          onClick={onSelectAllMatching}
          data-testid="bulk-select-all-matching"
        >
          {overCap
            ? t('grid.bulkSelectAllMatchingCapped', {
                cap: BULK_SELECT_ALL_MATCHING_CAP,
                total: totalMatching,
                defaultValue: 'Select the first {{cap}} of {{total}} matching',
              })
            : t('grid.selectAllTotal', { total: totalMatching, defaultValue: 'Select all {{total}}' })}
        </button>
      )}
      {/* Nothing ticked yet (`open`): no action has rows to act on. */}
      {count === 0 ? null : single ? (
        <SingleRecordActions
          menu={singleRowMenu!}
          fit={fit}
          onCount={setChosen}
          sink={sink}
          hostActions={hostActions}
        />
      ) : (
        <BulkActions
          selectedRows={selectedRows}
          actions={actions}
          actionDefs={actionDefs}
          pinned={pinned}
          objectFields={objectFields}
          recordVerdicts={recordVerdicts}
          allMatchingSelected={allMatchingSelected}
          onAction={onAction}
          onActionDef={onActionDef}
          fit={fit}
          onCount={setChosen}
          sink={sink}
        />
      )}
    </div>
  );
};

/**
 * Where a grid face that is not the table floats the bar: a zero-height box
 * drawn right AFTER the face's own scroller, the bar centred 12px above it.
 * Outside the scroller it sits at the scroller's bottom when the scroller is
 * bounded, and holds to the bottom of the page's own scroller when the face
 * grows with its rows (a child-table tab, the side record), as the table's
 * `floatingBar` does. Inside it, a scroller that does not scroll would hold
 * it at the end of its rows. The scroller keeps room at its end (`pb-16`) so
 * its last row scrolls clear of the bar.
 */
export const FloatingSelectionBarAnchor: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="pointer-events-none sticky bottom-0 z-30 h-0" data-testid="floating-selection-bar">
    <div className="absolute inset-x-0 bottom-3 flex justify-center px-4">{children}</div>
  </div>
);
