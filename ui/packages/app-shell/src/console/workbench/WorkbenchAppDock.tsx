// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's app Dock and its empty-environment block.
 *
 * - {@link WorkbenchAppDock} — one untitled row of app tiles under the greeting
 *   and the ask-AI box (its accessible name is 「Apps」): the person's product
 *   apps (`isProductApp` — the workbench, Setup, Studio and every other
 *   `com.objectstack.*` app left out), as many as fit the row, at most
 *   {@link DOCK_MAX_APPS}, then a thin divider and the fixed 「All apps」 tile,
 *   which opens the 「All apps」 panel (`WorkbenchAllAppsPanel`,
 *   objectstack#39942). Nothing wraps to a second row. Read-only: no drag, pin
 *   or reorder. On a phone (`layout="grid"`, objectstack#39886) the same apps
 *   in the same order sit in a four-by-two grid under the greeting:
 *   {@link DOCK_GRID_MAX_APPS} app cells at most, then 「All apps」 as the
 *   last cell, which opens the same panel as a bottom sheet.
 * - {@link useWorkbenchAddAppsKind} — what the main column's 「Add app」 slot,
 *   the start wizard (`WorkbenchStartWizard`), draws for this viewer. A viewer
 *   it has nothing for (a member who may not add apps) is told by the Dock
 *   instead, in a dashed box before 「All apps」.
 *
 * @module
 */

import { useLayoutEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid } from 'lucide-react';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { useMayAddApp } from '../../hooks/useAddAppEntries.js';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { useServedAppLabel } from '../../hooks/useServedAppLabel.js';
import { useAppOpenings } from '../../layout/useAppOpenings.js';
import { appAddressSegment, appIdentityKey } from '../../utils/appRoute.js';
import { isProductApp } from '../../utils/homePath.js';
import { LauncherAppIcon } from '../home/HomeAppsStrip.js';
import {
  DOCK_GRID_TILE_CLASSES,
  DOCK_ICON_BOX_CLASSES,
  DOCK_TILE_CLASSES,
  DOCK_TILE_WIDTH_PX,
} from '../home/launcherTile.js';
import { WorkbenchAllAppsPanel } from './WorkbenchAllAppsPanel.js';

/** The most apps the Dock draws before 「All apps」. */
export const DOCK_MAX_APPS = 8;

/** The phone grid's columns and rows: four by two, eight cells. */
const DOCK_GRID_CELLS = 4 * 2;
/**
 * The most apps the phone's grid draws: its eight cells less the one
 * 「All apps」 takes, the last.
 */
export const DOCK_GRID_MAX_APPS = DOCK_GRID_CELLS - 1;

/** The row's gap between tiles (`gap-1`), in px. */
const DOCK_GAP_PX = 4;
/** The divider before 「All apps」: 1 px wide with 4 px either side (`w-px mx-1`). */
const DOCK_DIVIDER_PX = 1 + 2 * 4;
/** The row's fixed tail: a gap, the divider, a gap, the 「All apps」 tile. */
const DOCK_TAIL_PX = DOCK_GAP_PX + DOCK_DIVIDER_PX + DOCK_GAP_PX + DOCK_TILE_WIDTH_PX;

/**
 * How many app tiles fit a Dock row `width` px wide, beside the fixed tail
 * when `withTail` (the divider and 「All apps」), capped at
 * {@link DOCK_MAX_APPS}. `n` tiles take `n * tile + (n - 1) * gap`.
 *
 * A row that measures 0 wide has not been laid out (no layout engine, or
 * `display: none`) and gets the cap: an unmeasured row draws the design's
 * full row rather than guess an empty one.
 */
export function dockAppCapacity(width: number, withTail = true): number {
  if (!(width > 0)) return DOCK_MAX_APPS;
  const room = width - (withTail ? DOCK_TAIL_PX : 0) + DOCK_GAP_PX;
  const fits = Math.floor(room / (DOCK_TILE_WIDTH_PX + DOCK_GAP_PX));
  return Math.max(0, Math.min(DOCK_MAX_APPS, fits));
}

/**
 * {@link dockAppCapacity} for the element `el`, measured before paint and
 * again whenever it resizes (a window resize, the sidebar or the chat dock
 * opening beside the page), from the row's own width, never the window's.
 */
function useDockCapacity(el: HTMLElement | null, withTail: boolean): number {
  const [capacity, setCapacity] = useState(DOCK_MAX_APPS);
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => setCapacity(dockAppCapacity(el.getBoundingClientRect().width, withTail));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, withTail]);
  return capacity;
}

/**
 * What the main column's 「Add app」 block draws for this viewer on an
 * environment with no product app: the doors for a viewer who may add an app
 * (`useMayAddApp`, the sidebar app menu's own gate); for an administrator who
 * may not author metadata, the reason; for anyone else nothing — the Dock's
 * empty box tells them.
 */
export function useWorkbenchAddAppsKind(): 'doors' | 'authoring-gate' | null {
  const mayAddApp = useMayAddApp();
  const { isAdmin } = useWorkspaceAdminStatus();
  const canAuthorMetadata = useCanAuthorMetadata();
  if (mayAddApp) return 'doors';
  if (isAdmin && !canAuthorMetadata) return 'authoring-gate';
  return null;
}

export interface WorkbenchAppDockProps {
  /** The launcher's apps (`useLauncherApps`), in the switcher's order. */
  launcherApps: readonly any[];
  /** Every app the router knows, for each app's address (`appAddressSegment`). */
  routeApps: readonly any[];
  /**
   * `row` (the default): one row, as many as fit. `grid`: a phone's four-by-two
   * grid, 「All apps」 the last cell (objectstack#39886).
   */
  layout?: 'row' | 'grid';
}

export function WorkbenchAppDock({ launcherApps, routeApps, layout = 'row' }: WorkbenchAppDockProps) {
  const { t } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  const addAppsKind = useWorkbenchAddAppsKind();
  const openingOf = useAppOpenings();
  const [row, setRow] = useState<HTMLElement | null>(null);
  const capacity = useDockCapacity(row, true);

  // The switcher's order: `/meta/app`'s, through `filterActiveApps` and the
  // `/me/apps` hide (`useLauncherApps`). No app carries a sort key, so this is
  // in effect install order.
  const productApps = launcherApps.filter(isProductApp);
  const grid = layout === 'grid';
  const shown = productApps.slice(
    0,
    grid ? DOCK_GRID_MAX_APPS : capacity,
  );
  // A member with no product app and no 「Add app」 block is told here.
  const showEmpty = productApps.length === 0 && addAppsKind === null;

  const allAppsLabel = t('workbench.dock.allApps', { defaultValue: 'All apps' });
  const emptyText = t('workbench.dock.empty', { defaultValue: 'No apps have been set up for you yet' });
  const appTile = (app: any, tileClasses: string) => {
    const label = appLabel(app);
    // objectstack#46560 — a desktop opens the page last open in the app; a phone, the app's home.
    const opening = grid ? null : openingOf(app);
    return (
      <Link
        // ADR-0048: the app's one address — its package id, or its
        // name when it is not its package's first app.
        to={opening?.to ?? `/apps/${appAddressSegment(routeApps as any[], app) ?? app.name}`}
        state={opening?.state}
        title={label}
        data-testid={`workbench-dock-app-${appIdentityKey(routeApps as any[], app)}`}
        className={tileClasses}
      >
        <LauncherAppIcon app={app} boxClassName={DOCK_ICON_BOX_CLASSES} glyphClassName="size-[22px]" />
        <span className="w-full truncate text-xs font-medium">{label}</span>
      </Link>
    );
  };
  // objectstack#39942 — 「All apps」 opens the panel of every app the person
  // may open, the ones left out here and the platform's own: a popover from
  // 768 px up, a bottom sheet in the phone grid.
  const allAppsTile = (tileClasses: string, variant: 'auto' | 'sheet') => (
    <WorkbenchAllAppsPanel launcherApps={launcherApps} routeApps={routeApps} variant={variant}>
      <button
        type="button"
        title={allAppsLabel}
        aria-haspopup="dialog"
        data-testid="workbench-dock-all-apps"
        className={cn(tileClasses, 'text-muted-foreground hover:text-foreground')}
      >
        <span className={cn(DOCK_ICON_BOX_CLASSES, 'bg-muted transition-transform group-hover:scale-105')}>
          <LayoutGrid className="size-[22px]" aria-hidden />
        </span>
        <span className="w-full truncate text-xs font-medium">{allAppsLabel}</span>
      </button>
    </WorkbenchAllAppsPanel>
  );

  if (grid) {
    // Greeting → grid → the rest (objectstack#39886): no divider, 「All apps」
    // is the last cell, after the apps or the empty note.
    return (
      <nav
        aria-label={t('workbench.dock.label', { defaultValue: 'Apps' })}
        data-testid="workbench-app-dock"
        data-dock-layout="grid"
        className="w-full min-w-0"
      >
        <ul className="grid grid-cols-4 gap-1">
          {shown.map((app) => (
            <li key={appIdentityKey(routeApps as any[], app)} className="min-w-0">
              {appTile(app, DOCK_GRID_TILE_CLASSES)}
            </li>
          ))}
          {showEmpty && (
            <li className="col-span-3 flex min-w-0">
              <p
                className="flex min-h-12 flex-1 items-center rounded-lg border border-dashed px-3 text-sm text-muted-foreground"
                data-testid="workbench-dock-empty"
              >
                {emptyText}
              </p>
            </li>
          )}
          <li className="min-w-0">{allAppsTile(DOCK_GRID_TILE_CLASSES, 'sheet')}</li>
        </ul>
      </nav>
    );
  }

  return (
    <nav
      ref={setRow}
      aria-label={t('workbench.dock.label', { defaultValue: 'Apps' })}
      data-testid="workbench-app-dock"
      className="flex w-full min-w-0 items-center gap-1"
    >
      {shown.length > 0 && (
        <ul className="flex min-w-0 items-center gap-1">
          {shown.map((app) => (
            <li key={appIdentityKey(routeApps as any[], app)} className="shrink-0">
              {appTile(app, DOCK_TILE_CLASSES)}
            </li>
          ))}
        </ul>
      )}
      {showEmpty && (
        <p
          className="flex min-h-12 flex-1 items-center self-stretch rounded-lg border border-dashed px-4 text-sm text-muted-foreground"
          data-testid="workbench-dock-empty"
        >
          {emptyText}
        </p>
      )}
      {(shown.length > 0 || showEmpty) && (
        <span aria-hidden className="mx-1 h-10 w-px shrink-0 bg-border" data-testid="workbench-dock-divider" />
      )}
      {allAppsTile(DOCK_TILE_CLASSES, 'auto')}
    </nav>
  );
}
