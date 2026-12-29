// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39927 — what the list's content area draws while it waits for
 * rows it has none of.
 *
 * ⭐ On the list's FIRST load in the grid view it draws the table part of the
 * route slot's grid skeleton (app-shell's `SkeletonGrid`), row for row: a
 * header row and body rows of the real grid's height, each with its line, and
 * the same grey bars in them. The route slot draws that skeleton with the page
 * bar, the view bar and the condition row above the table; the list draws its
 * real bars there, at the same heights, so the grey rows sit where the
 * skeleton's rows sat and where the grid's rows will sit. The reader sees grey
 * bars turn into text in place, not a second loader at other offsets.
 *
 * The markup of {@link ListGridSkeletonRows} is the twin of `SkeletonGrid`'s
 * table: app-shell's geometry test renders both and holds them equal, so a
 * change to one side without the other goes red.
 *
 * On a return to rows the reader has seen, the grey bars stay away for 200 ms:
 * the held rows come sooner, and bars drawn before them would only flash
 * (objectstack#46560).
 *
 * Every other wait (a later reload that emptied the rows, a first load in a
 * kanban, calendar or gallery) keeps the stack of rows it drew before. Every
 * grey bar is the shared `Skeleton` primitive, the one pulse every skeleton
 * uses (one keyframe, one duration, one opacity range).
 */

import * as React from 'react';
import { cn, Skeleton } from '@object-ui/components';

/** Columns of grey bars in a skeleton row, as `SkeletonGrid` draws them. */
const GRID_SKELETON_COLUMNS = 5;
/** Body rows, as `SkeletonGrid` draws them. */
const GRID_SKELETON_ROWS = 8;

/** The header row: the real grid header's 36 px, its line included. */
export const GRID_SKELETON_HEADER_ROW = 'flex h-9 shrink-0 items-center gap-4 border-b bg-muted/30 px-4';
/** A body row: the real grid row's 36 px, its line included. */
export const GRID_SKELETON_BODY_ROW = 'flex h-9 shrink-0 items-center gap-4 border-b px-4';
/** A header label bar. */
export const GRID_SKELETON_HEADER_BAR = 'h-3 flex-1';
/** A cell bar; the first column's is capped like a record name. */
export const GRID_SKELETON_CELL_BAR = 'h-4 flex-1';
export const GRID_SKELETON_FIRST_CELL_BAR = 'h-4 flex-1 max-w-[200px]';

/**
 * The table part of the grid skeleton: a header row and the body rows. The
 * twin of `SkeletonGrid`'s table (see the module note).
 */
export function ListGridSkeletonRows() {
  return (
    <div data-slot="grid-skeleton-table" className="flex w-full flex-col">
      <div className={GRID_SKELETON_HEADER_ROW}>
        {Array.from({ length: GRID_SKELETON_COLUMNS }).map((_, i) => (
          <Skeleton key={`header-${i}`} className={GRID_SKELETON_HEADER_BAR} />
        ))}
      </div>
      {Array.from({ length: GRID_SKELETON_ROWS }).map((_, rowIdx) => (
        <div key={`row-${rowIdx}`} className={GRID_SKELETON_BODY_ROW}>
          {Array.from({ length: GRID_SKELETON_COLUMNS }).map((_, colIdx) => (
            <Skeleton
              key={`cell-${rowIdx}-${colIdx}`}
              className={colIdx === 0 ? GRID_SKELETON_FIRST_CELL_BAR : GRID_SKELETON_CELL_BAR}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Whether the list is still on its first load: true until `loading` has been
 * false once. Derived state, set during render, so the first frame that has
 * rows (or an answer) is already past it.
 */
export function useListFirstLoad(loading: boolean): boolean {
  const [settledOnce, setSettledOnce] = React.useState(!loading);
  if (!loading && !settledOnce) setSettledOnce(true);
  return !settledOnce;
}

export interface ListLoadingStateProps {
  /** The list has not answered once yet (`useListFirstLoad`). */
  firstLoad: boolean;
  /** The reader returns to rows they have seen (`hasShownRows`): the grey bars come only when the rows take long. */
  returning?: boolean;
  /** The visualization the list draws (`grid`, `kanban`, …). */
  view: string;
  /** The screen-reader line, already translated. */
  label: string;
}

/** The list's content area while it waits for rows (see the module note). */
export function ListLoadingState({ firstLoad, returning = false, view, label }: ListLoadingStateProps) {
  const gridShaped = firstLoad && view === 'grid';
  return (
    <div
      className={cn(
        'flex h-full min-h-[200px] flex-col',
        !gridShaped && 'gap-2 p-4',
        returning && 'transition-opacity delay-200 duration-150 starting:opacity-0',
      )}
      data-testid="list-loading"
      data-first-load={gridShaped ? 'grid' : undefined}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">{label}</span>
      {gridShaped ? (
        <ListGridSkeletonRows />
      ) : (
        [0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-9" />)
      )}
    </div>
  );
}
