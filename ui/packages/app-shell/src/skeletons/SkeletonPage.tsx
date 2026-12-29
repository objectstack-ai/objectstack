/**
 * SkeletonPage
 *
 * Skeleton loading placeholder for an authored page (objectstack#39927): the
 * page header (title and description, the header's acts at its end) above
 * the region layout a page most often uses, one wide column holding two
 * cards. Drawn for the `page` skeleton kind. As in `SkeletonGrid`, the header
 * draws what the shell keeps there while the sidebar is collapsed.
 * @module
 */

import { Skeleton } from '@object-ui/components';
import { useShellSidebarExpandSlot } from '../layout/shellPageActionsSlot.js';

export function SkeletonPage() {
  const renderSidebarExpand = useShellSidebarExpandSlot();
  return (
    <div className="flex w-full flex-col" data-skeleton-shape="page">
      {/* The page header. */}
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-3 sm:px-6">
        {renderSidebarExpand?.()}
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-8 w-24" />
      </div>

      {/* One wide column, two cards. */}
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 sm:p-6">
        {[0, 1].map((card) => (
          <div key={`card-${card}`} className="space-y-3 rounded-lg border p-4">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className={card === 0 ? 'h-32 w-full' : 'h-20 w-full'} />
          </div>
        ))}
      </div>
    </div>
  );
}
