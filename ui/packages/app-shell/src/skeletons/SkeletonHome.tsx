/**
 * SkeletonHome
 *
 * Skeleton loading placeholder for a home (objectstack#39927), in the layout
 * the home draws (`WorkbenchHomePage`, the page `/home` lands a new person
 * on): the greeting line and the line under it, a row of app tiles below the
 * desktop home's 1024 px (from there up the left menu lists the apps), then two
 * list cards side by side from 1280 px (stacked below it), each a title over
 * three rows. It places the collapsed sidebar's button before the greeting,
 * as the home does (objectstack#47411).
 * @module
 */

import { Skeleton } from '@object-ui/components';
import { useDesktopHome } from '../hooks/useDesktopHome.js';
import { useShellSidebarExpandSlot } from '../layout/shellPageActionsSlot.js';

/** App tiles in the row. */
const TILES = 4;
/** Rows in a list card. */
const LIST_ROWS = 3;

export function SkeletonHome() {
  const desktop = useDesktopHome();
  const renderSidebarExpand = useShellSidebarExpandSlot();
  const greeting = (
    <div className="space-y-2">
      <Skeleton className="h-8 w-72 max-w-full" />
      <Skeleton className="h-3 w-48" />
    </div>
  );
  return (
    <div className="w-full px-4 pt-7 pb-16 sm:px-6 lg:px-8" data-skeleton-shape="home">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
        {/* The greeting, and the line summing up what is waiting. */}
        {renderSidebarExpand ? (
          <div className="flex items-start gap-2 [&>button]:mt-0.5 [&>div]:flex-1">
            {renderSidebarExpand()}
            {greeting}
          </div>
        ) : (
          greeting
        )}

        {/* The app tiles. */}
        {!desktop && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: TILES }).map((_, i) => (
              <div key={`tile-${i}`} className="flex items-center gap-3 rounded-lg border p-3">
                <Skeleton className="size-9 rounded-md" />
                <Skeleton className="h-4 flex-1" />
              </div>
            ))}
          </div>
        )}

        {/* Two list cards. */}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {[0, 1].map((card) => (
            <div key={`list-${card}`} className="overflow-hidden rounded-lg border">
              <div className="flex h-10 items-center px-3">
                <Skeleton className="h-4 w-32" />
              </div>
              {Array.from({ length: LIST_ROWS }).map((_, row) => (
                <div key={`list-${card}-row-${row}`} className="flex h-11 items-center gap-3 border-t px-3">
                  <Skeleton className="size-6 rounded-full" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="h-3 w-12" />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
