/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { ChevronRight, ChevronDown } from 'lucide-react';
import { cn } from '@object-ui/components';
import { aggregationLabelOf, serverSummaryOf, type AggregationResult } from './useGroupedData';
import { plainFigureLabel, useSummaryTranslation } from './useColumnSummary';

export interface GroupRowProps {
  /** Unique key identifying this group */
  groupKey: string;
  /**
   * Display label for the group: the field value, or for an empty key the
   * grid's empty-value string `grid.empty` ("Empty" in English).
   */
  label: string;
  /**
   * The group's size. On a server-grouped grid this is the header query's
   * `count` — the group's TOTAL, not the rows on screen (objectui#7189).
   */
  count: number;
  /** Whether the group is collapsed */
  collapsed: boolean;
  /** Computed aggregation results for this group */
  aggregations?: AggregationResult[];
  /**
   * Small grey caption drawn before the value pill (the field label being
   * grouped on, e.g. "Status"). When omitted, no caption is drawn — nested
   * subgroups leave it to their parent's band.
   */
  fieldLabel?: string;
  /**
   * Optional Tailwind class string applied to the group label "pill".
   *
   * Derive it the way the cell renderer of the same field value derives it,
   * or the header and the cell under it disagree on one option's colour
   * (objectui#5183): prefer `getBadgeHexAppearance(color)` from
   * `@object-ui/fields` and use its `className`, falling back to
   * `getBadgeColorClasses(color)` (the declared family, else the neutral
   * badge) when it returns `undefined`. When
   * omitted, the label renders as plain text with a subtle muted background.
   */
  labelColorClass?: string;
  /**
   * Inline style accompanying `labelColorClass`. **Required whenever the
   * class string came from `getBadgeHexAppearance`** — that className reads
   * CSS custom properties which only this style declares, so passing the
   * class alone paints a pill against undefined variables. Pass the helper's
   * `style` verbatim; leave unset on the palette-family path.
   */
  labelColorStyle?: React.CSSProperties;
  /**
   * Nesting level of the group, 0 for the outermost. Indents the band's
   * content, since every band of a grouped grid spans the same columns.
   */
  depth?: number;
  /** Callback when the group header is clicked to toggle collapse */
  onToggle: (key: string) => void;
}

/**
 * The figure of an aggregation that came with no text of its own, for a host
 * that draws this row itself: the cell's own text when the result
 * carries one (a date-family `min` / `max`), otherwise the number — whole as
 * is, fractional at two places. No answer, or no finite number, is a dash:
 * ⛔ never `NaN` (objectstack#32119).
 */
function aggregateText(agg: AggregationResult): string {
  if (agg.display !== undefined) return agg.display;
  if (agg.value === null || !Number.isFinite(agg.value)) return '\u2014';
  return Number.isInteger(agg.value) ? String(agg.value) : agg.value.toFixed(2);
}

/** Left inset of a band's content per nesting level (Tailwind steps, no inline style). */
const DEPTH_INSET = ['ps-3', 'ps-8', 'ps-12', 'ps-16'] as const;

/**
 * GroupRow draws the content of one group BAND of a grouped grid
 * (objectui#12620): the chevron, the grouped field's caption, the value pill,
 * the count and the aggregations, in one 36 px line. Where the line is too
 * narrow for the figures (a phone), they go below the heading, each one whole.
 * The grid draws ONE table
 * with ONE header; `data-table` puts this content in a band row whose single
 * cell spans every column, followed by the group's rows. Collapsing a group
 * removes its rows from the table and keeps its band.
 *
 * The content sticks to the start edge of the grid's scroller, so a band stays
 * readable while the table is scrolled horizontally.
 */
export const GroupRow: React.FC<GroupRowProps> = ({
  groupKey,
  label,
  count,
  collapsed,
  aggregations,
  fieldLabel,
  labelColorClass,
  labelColorStyle,
  depth = 0,
  onToggle,
}) => {
  const { t } = useSummaryTranslation();
  const pillClass = labelColorClass
    ? cn('inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium', labelColorClass)
    : 'inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground';

  return (
    <div data-testid={`group-row-${groupKey}`} className="group/grouprow sticky start-0 w-max max-w-full">
      <button
        type="button"
        className={cn(
          'flex min-h-9 items-center gap-2 py-1 pe-3 text-sm text-start rounded-md hover:bg-muted/40 transition-colors',
          DEPTH_INSET[Math.min(depth, DEPTH_INSET.length - 1)],
        )}
        onClick={() => onToggle(groupKey)}
        aria-expanded={!collapsed}
      >
        {collapsed
          ? <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground rtl:rotate-180" />
          : <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5">
          <span className="flex min-w-0 items-center gap-2">
            {fieldLabel && (
              <span className="text-xs font-medium text-muted-foreground tracking-wide group-label-caption">
                {fieldLabel}
              </span>
            )}
            <span className={cn(pillClass, 'group-label')} style={labelColorStyle}>{label}</span>
            <span className="text-xs text-muted-foreground tabular-nums group-count">{count}</span>
          </span>
          {aggregations && aggregations.length > 0 && (
            <span className="flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground group-aggregations">
              {aggregations.map((agg) => (
                <span key={`${agg.field}-${agg.type}`} className="whitespace-nowrap">
                  {aggregationLabelOf(agg) ?? plainFigureLabel(serverSummaryOf(agg.type) ?? agg.type, aggregateText(agg), t)}
                </span>
              ))}
            </span>
          )}
        </span>
      </button>
    </div>
  );
};
