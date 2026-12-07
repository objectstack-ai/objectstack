/**
 * The row-edge overlay placement of `ObjectGrid`'s Actions column
 * (objectstack#40009): a right-pinned column of no width whose cells hold the
 * row's actions in a small cluster at the row's right edge, drawn only while
 * the row is hovered or holds the focus, while its menu is open, and always on
 * a device with no hover. Nothing covers a data column at rest, and the column
 * takes no width from the table.
 *
 * `./objectGridActionsColumn` builds the column; `ObjectGrid` draws it this way
 * when its host asks for it (`rowActionsPlacement: 'overlay'`) and while the
 * table overflows its scroll box (`./objectGridInlineActionFold`).
 */

import React from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  DisabledReasonTrigger,
  resolveIcon,
  useDisabledReason,
} from '@object-ui/components';
import { MoreVertical } from 'lucide-react';
import { hasDeclaredPredicate } from '@object-ui/core';
import { useObjectTranslation, useRowPredicate } from '@object-ui/react';
import {
  RowActionMenuItems,
  formatActionLabel,
  useRowActionPlan,
  type RowActionDef,
  type RowActionMenuProps,
} from './components/RowActionMenu';

/**
 * The header cell: no width, no padding, no edge rule. Its label is kept for
 * assistive technology and hidden from view (`[&>*]:sr-only` on the label the
 * table draws inside it). `sticky right-0` is what the table reads as a
 * right-pinned column; `!` beats the `1%` width the table writes inline for a
 * `fitContent` column, so the column measures no width at all.
 */
export const ROW_ACTIONS_OVERLAY_HEADER_CLASSES = 'sticky right-0 z-10 w-0! min-w-0! max-w-0! p-0 border-0 [&>*]:sr-only';

/**
 * The body cell: no width, no padding, and its overflow shown, so the cluster
 * inside it, positioned from the cell (a sticky cell is its containing block),
 * reaches over the last visible column's right edge. `sticky!` holds the pin
 * where the table adds `relative` to every cell of a select-first grid.
 */
export const ROW_ACTIONS_OVERLAY_CELL_CLASSES = 'sticky! right-0 z-10 w-0! min-w-0! max-w-0! p-0 border-0 overflow-visible';

/**
 * The cluster. At rest it is transparent and lets the pointer through to the
 * cell under it; it shows on the row's hover and focus-within, while its own
 * menu is open (the trigger's `data-state=open`) and always under
 * `(hover: none)`. Never `display: none`: its controls stay in the tab order,
 * so tabbing into the row reaches them and shows the cluster.
 */
export const ROW_ACTIONS_OVERLAY_CLUSTER_CLASSES = [
  'absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 rounded-md border bg-background shadow-sm px-0.5',
  'opacity-0 pointer-events-none transition-opacity',
  'group-hover/row:opacity-100 group-hover/row:pointer-events-auto',
  'group-focus-within/row:opacity-100 group-focus-within/row:pointer-events-auto',
  'has-[[data-state=open]]:opacity-100 has-[[data-state=open]]:pointer-events-auto',
  '[@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto',
].join(' ');

const OVERLAY_FALLBACKS: Record<string, string> = { 'grid.openMenu': 'Open menu' };

function useOverlayTranslation() {
  const { t } = useObjectTranslation();
  return (key: string) => {
    const v = t(key);
    return v === key ? (OVERLAY_FALLBACKS[key] ?? key) : v;
  };
}

/**
 * A primary row action drawn as an icon alone, its label in the tooltip and
 * as its accessible name. `disabled` is read the way the inline button and the
 * "⋮" item read it, and a disabled one carries its reason in the tooltip that
 * wraps it, with the label above the reason.
 */
const RowActionIconButton: React.FC<{
  def: RowActionDef;
  row: any;
  Icon: React.ComponentType<{ className?: string }>;
  objectFields?: unknown;
  onActionDef?: (def: RowActionDef, row: any) => void;
}> = ({ def, row, Icon, objectFields, onActionDef }) => {
  const disabledVerdict = useRowPredicate(def.disabled, row, {
    fallback: true, warnOnError: true, label: `${def.name}:disabled`, fields: objectFields,
  });
  const isDisabled = hasDeclaredPredicate(def.disabled) && disabledVerdict;
  const disabledReason = useDisabledReason(isDisabled, def.disabledReason);
  const label = def.label ?? formatActionLabel(def.name);
  const button = (
    <Button
      variant="ghost"
      size="icon"
      className="size-7"
      data-testid={`row-action-overlay-${def.name}`}
      aria-label={label}
      disabled={isDisabled}
      aria-describedby={disabledReason?.id}
      onClick={(e) => { e.stopPropagation(); if (!isDisabled) onActionDef?.(def, row); }}
    >
      <Icon className="h-4 w-4" />
    </Button>
  );
  if (disabledReason) {
    return <DisabledReasonTrigger reason={disabledReason} heading={label}>{button}</DisabledReasonTrigger>;
  }
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent><p>{label}</p></TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

/**
 * One row's overlay cluster. The inline budget is one primary action, drawn
 * only when its icon resolves; a primary without one stays in the menu, at the
 * top, where the plan puts every primary over the budget. So the row reaches
 * exactly what the column placement and the row's context menu reach.
 */
export const RowActionsOverlay: React.FC<RowActionMenuProps> = (props) => {
  const { row, objectFields, onActionDef, onActionsDemand } = props;
  const t = useOverlayTranslation();
  // Both plans are read every render (hooks), and the one whose primary can
  // be drawn as an icon is used.
  const withPrimary = useRowActionPlan(props, 1);
  const menuOnly = useRowActionPlan(props, 0);
  const primary = withPrimary.inline[0];
  const PrimaryIcon = primary ? resolveIcon(primary.icon) : null;
  const drawsPrimary = !!primary && !!PrimaryIcon;
  const plan = drawsPrimary ? withPrimary : menuOnly;
  if (plan.inline.length === 0 && plan.menuCount === 0) return null;
  return (
    <div
      className={ROW_ACTIONS_OVERLAY_CLUSTER_CLASSES}
      data-testid="row-actions-overlay"
      onClick={(e) => e.stopPropagation()}
      // [objectstack#34208] Reaching the row's actions asks the record-grained
      // verdicts, as the column's cell does.
      onPointerEnter={onActionsDemand}
      onFocus={onActionsDemand}
    >
      {drawsPrimary && PrimaryIcon && (
        <RowActionIconButton
          def={primary}
          row={row}
          Icon={PrimaryIcon}
          objectFields={objectFields}
          onActionDef={onActionDef}
        />
      )}
      {plan.menuCount > 0 && (
        <DropdownMenu onOpenChange={(open) => { if (open) onActionsDemand?.(); }}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground focus-visible:text-foreground data-[state=open]:text-foreground"
              data-testid="row-action-trigger"
            >
              <MoreVertical className="h-4 w-4" />
              <span className="sr-only">{t('grid.openMenu')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <RowActionMenuItems plan={plan} props={props} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
};
