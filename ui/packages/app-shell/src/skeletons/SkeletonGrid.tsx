/**
 * SkeletonGrid
 *
 * Skeleton loading placeholder for grid/table views, drawn in the frame of an
 * object's list page (objectstack#39927) so the list lands into it in place:
 * the page bar (48 px from 768 px up, 44 px below, with its line), the view bar
 * (40 px), the condition row (40 px), then the table — a header row and body
 * rows of the grid's 36 px, each with its line.
 *
 * ⭐ The table part is the twin of the list's own first-load rows
 * (`ListGridSkeletonRows` in `@object-ui/plugin-list`'s `ListLoadingState`):
 * when the list mounts it draws its real bars at these heights and the same
 * rows below them, so the grey rows keep their place until the grid's rows
 * replace them. `SkeletonGrid.geometry-39927.test.tsx` holds the two tables
 * equal.
 *
 * Its page bar draws what the page's own will while the sidebar is collapsed
 * (`useShellSidebarExpandSlot`), so the shell adds no bar above it.
 * @module
 */

import { cn, PAGE_BAR_HEIGHT, Skeleton } from '@object-ui/components';
import { useShellSidebarExpandSlot } from '../layout/shellPageActionsSlot.js';

interface SkeletonGridProps {
  /** Number of skeleton rows to render */
  rows?: number;
  /** Number of columns to render */
  columns?: number;
}

/** The header row: the real grid header's 36 px, its line included. */
const HEADER_ROW = 'flex h-9 shrink-0 items-center gap-4 border-b bg-muted/30 px-4';
/** A body row: the real grid row's 36 px, its line included. */
const BODY_ROW = 'flex h-9 shrink-0 items-center gap-4 border-b px-4';
const HEADER_BAR = 'h-3 flex-1';
const CELL_BAR = 'h-4 flex-1';
const FIRST_CELL_BAR = 'h-4 flex-1 max-w-[200px]';

export function SkeletonGrid({ rows = 8, columns = 5 }: SkeletonGridProps) {
  const renderSidebarExpand = useShellSidebarExpandSlot();
  return (
    <div className="flex w-full flex-col" data-skeleton-shape="grid">
      {/* The page bar: the object's name, the page's acts at its end. */}
      <div className={cn('flex h-11 shrink-0 items-center gap-3 border-b px-4', PAGE_BAR_HEIGHT)}>
        {renderSidebarExpand?.()}
        <Skeleton className="h-4 w-32" />
        <div className="ms-auto flex items-center gap-2">
          <Skeleton className="h-7 w-24" />
        </div>
      </div>

      {/* The view bar: the view switcher and View settings; search and New. */}
      <div className="flex h-10 shrink-0 items-center gap-2 px-4">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-5 w-24" />
        <div className="ms-auto flex items-center gap-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-7 w-16" />
        </div>
      </div>

      {/* The condition row. */}
      <div className="flex h-10 shrink-0 items-center gap-2 px-4">
        <Skeleton className="h-6 w-24 rounded-full" />
        <Skeleton className="h-6 w-20 rounded-full" />
      </div>

      {/* The table: the twin of the list's first-load rows (see the module note). */}
      <div data-slot="grid-skeleton-table" className="flex w-full flex-col">
        <div className={HEADER_ROW}>
          {Array.from({ length: columns }).map((_, i) => (
            <Skeleton key={`header-${i}`} className={HEADER_BAR} />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, rowIdx) => (
          <div key={`row-${rowIdx}`} className={BODY_ROW}>
            {Array.from({ length: columns }).map((_, colIdx) => (
              <Skeleton
                key={`cell-${rowIdx}-${colIdx}`}
                className={colIdx === 0 ? FIRST_CELL_BAR : CELL_BAR}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
