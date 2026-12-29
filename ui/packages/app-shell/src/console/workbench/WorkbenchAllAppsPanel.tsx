// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench's 「All apps」 panel (objectstack#39942): every app the person
 * may open, in one place, opened by the Dock's 「All apps」 tile — a popover
 * from 768 px up, a bottom sheet on a phone.
 *
 * - A search field on top, matching as the app switcher's search does (the
 *   app's served label, case-insensitive, anywhere in it).
 * - The launcher's product apps (`isProductApp`) as a grid of the Dock's
 *   tiles, in the launcher's order.
 * - Then 「Platform」: Setup, Studio and any other non-product app the
 *   launcher offers. Never the workbench itself: the panel is opened from it.
 * - For a viewer who may add apps (`useMayAddApp`), the 「Add app」 doors at the
 *   bottom (`useAddAppEntries`): 「New blank app」 and 「Install from
 *   Marketplace」.
 *
 * Keyboard: focus lands in the search field; ArrowDown enters the grid; the
 * arrows move through the tiles and doors, row by row; Enter opens; Escape
 * closes (the popover's and the sheet's own).
 *
 * {@link WorkbenchAllAppsPanel} wraps the element that opens it; `variant`
 * forces the popover or the sheet where the caller already knows its width
 * (the phone home's Dock cell asks for the sheet).
 *
 * @module
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  cn,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { addAppEntryClick, useAddAppEntries, useMayAddApp, type AddAppEntry } from '../../hooks/useAddAppEntries.js';
import { useServedAppLabel } from '../../hooks/useServedAppLabel.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { isRightToLeft } from '../../layout/consoleSidebarRail.js';
import { useAppOpenings } from '../../layout/useAppOpenings.js';
import { appAddressSegment, appIdentityKey } from '../../utils/appRoute.js';
import { isProductApp } from '../../utils/homePath.js';
import { isWorkbenchApp } from '../workbenchApp.js';
import { LauncherAppIcon } from '../home/HomeAppsStrip.js';
import { DOCK_ICON_BOX_CLASSES, DOCK_TILE_CLASSES } from '../home/launcherTile.js';

/** Tiles per grid row, in the popover and the sheet alike. */
export const ALL_APPS_COLUMNS = 4;

/** The panel's two groups of apps. */
export interface AllAppsGroups<T> {
  /** The product apps, in the launcher's order. */
  product: T[];
  /** The platform's own apps (Setup, Studio, …), never the workbench. */
  platform: T[];
}

/**
 * The launcher's apps split into the panel's groups, narrowed by `query` as
 * the app switcher narrows its list: the app's label (`labelOf`), lower-cased,
 * contains the trimmed, lower-cased query. The workbench is in neither group.
 */
export function allAppsPanelGroups<T extends { name?: unknown; _packageId?: unknown }>(
  launcherApps: readonly T[],
  query: string,
  labelOf: (app: T) => string,
): AllAppsGroups<T> {
  const needle = query.trim().toLocaleLowerCase();
  const product: T[] = [];
  const platform: T[] = [];
  for (const app of launcherApps) {
    if (isWorkbenchApp(app)) continue;
    if (needle && !labelOf(app).toLocaleLowerCase().includes(needle)) continue;
    (isProductApp(app) ? product : platform).push(app);
  }
  return { product, platform };
}

/** A cell in the panel's keyboard grid: its row, its column. */
export interface AllAppsCell {
  row: number;
  col: number;
}

/** Left and right swapped, for a grid laid out right to left. */
const MIRRORED_KEY: Readonly<Record<string, string>> = { ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' };

/**
 * Where an arrow key moves from `at` in a grid whose rows are `rowLengths`
 * long (each group's tiles wrapped at {@link ALL_APPS_COLUMNS}, then one row
 * per 「Add app」 door). Left and Right walk the reading order across rows (the
 * caller swaps the two in a right-to-left page); Up
 * and Down keep the column, clamped to a shorter row. `null` means the move
 * leaves the grid: Up from the first row (back to the search field), or any
 * move past either end.
 */
export function allAppsGridMove(rowLengths: readonly number[], at: AllAppsCell, key: string): AllAppsCell | null {
  const flat = (cell: AllAppsCell) => rowLengths.slice(0, cell.row).reduce((sum, n) => sum + n, 0) + cell.col;
  const fromFlat = (index: number): AllAppsCell | null => {
    let rest = index;
    for (let row = 0; row < rowLengths.length; row++) {
      if (rest < rowLengths[row]) return { row, col: rest };
      rest -= rowLengths[row];
    }
    return null;
  };
  switch (key) {
    case 'ArrowRight':
      return fromFlat(flat(at) + 1);
    case 'ArrowLeft':
      return flat(at) === 0 ? null : fromFlat(flat(at) - 1);
    case 'ArrowDown':
    case 'ArrowUp': {
      const row = at.row + (key === 'ArrowDown' ? 1 : -1);
      if (row < 0 || row >= rowLengths.length) return null;
      return { row, col: Math.min(at.col, rowLengths[row] - 1) };
    }
    default:
      return null;
  }
}

/** `items` cut into rows of {@link ALL_APPS_COLUMNS}. */
function chunk<T>(items: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += ALL_APPS_COLUMNS) rows.push(items.slice(i, i + ALL_APPS_COLUMNS));
  return rows;
}

const CELL_ATTR = 'data-all-apps-cell';

export interface WorkbenchAllAppsPanelContentProps {
  /** The launcher's apps (`useLauncherApps`), in the switcher's order. */
  launcherApps: readonly any[];
  /** Every app the router knows, for each app's address (`appAddressSegment`). */
  routeApps: readonly any[];
  /** Called when the person opens an app or a door, so the host closes. */
  onNavigate?: () => void;
  /** Open each app on the page last open in it (the popover); the sheet opens the app's home. */
  toLastPage?: boolean;
  /** Focus the search field on mount (the popover; the sheet leaves it to a tap). */
  autoFocusSearch?: boolean;
}

/** The panel's body: the search field, the two groups, the 「Add app」 doors. */
export function WorkbenchAllAppsPanelContent({
  launcherApps,
  routeApps,
  onNavigate,
  autoFocusSearch = true,
  toLastPage = false,
}: WorkbenchAllAppsPanelContentProps) {
  const { t } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  const mayAddApp = useMayAddApp();
  const openingOf = useAppOpenings();
  const addEntries = useAddAppEntries();
  const doors: AddAppEntry[] = mayAddApp ? addEntries : [];
  const [query, setQuery] = React.useState('');
  const searchRef = React.useRef<HTMLInputElement>(null);
  const gridRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (autoFocusSearch) searchRef.current?.focus();
  }, [autoFocusSearch]);

  const { product, platform } = allAppsPanelGroups(launcherApps, query, (app: any) => appLabel(app));
  const productRows = chunk(product);
  const platformRows = chunk(platform);
  const rowLengths = [...productRows, ...platformRows].map((row) => row.length).concat(doors.map(() => 1));
  const platformRowStart = productRows.length;
  const doorRowStart = productRows.length + platformRows.length;
  const nothingOffered = launcherApps.every((app) => isWorkbenchApp(app)) && doors.length === 0;

  const focusCell = (cell: AllAppsCell) => {
    gridRef.current?.querySelector<HTMLElement>(`[${CELL_ATTR}="${cell.row}:${cell.col}"]`)?.focus();
  };

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && rowLengths.length > 0) {
      event.preventDefault();
      focusCell({ row: 0, col: 0 });
    }
  };

  const onGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const attr = (event.target as HTMLElement).getAttribute?.(CELL_ATTR);
    if (!attr || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const [row, col] = attr.split(':').map(Number);
    // Right to left, the next tile is on the left.
    const key = isRightToLeft(event.currentTarget) ? (MIRRORED_KEY[event.key] ?? event.key) : event.key;
    const next = allAppsGridMove(rowLengths, { row, col }, key);
    if (next) focusCell(next);
    else if (key === 'ArrowUp' || (key === 'ArrowLeft' && row === 0 && col === 0)) searchRef.current?.focus();
  };

  const appHref = (app: any) => `/apps/${appAddressSegment(routeApps as any[], app) ?? app.name}`;
  // One grid per group; each tile names its keyboard cell (row, column).
  const renderGroup = (apps: readonly any[], firstRow: number, testId: string) => (
    <ul className="grid grid-cols-4 gap-1" data-testid={testId}>
      {apps.map((app, index) => {
        const label = appLabel(app);
        const cell = `${firstRow + Math.floor(index / ALL_APPS_COLUMNS)}:${index % ALL_APPS_COLUMNS}`;
        const key = appIdentityKey(routeApps as any[], app);
        const opening = toLastPage ? openingOf(app) : null;
        return (
          <li key={key} className="min-w-0">
            <Link
              to={opening?.to ?? appHref(app)}
              state={opening?.state}
              title={label}
              onClick={onNavigate}
              {...{ [CELL_ATTR]: cell }}
              data-testid={`workbench-all-apps-app-${key}`}
              className={cn(DOCK_TILE_CLASSES, 'w-full outline-none focus-visible:ring-2 focus-visible:ring-ring')}
            >
              <LauncherAppIcon app={app} boxClassName={DOCK_ICON_BOX_CLASSES} glyphClassName="size-[22px]" />
              <span className="w-full truncate text-xs font-medium">{label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  const searchLabel = t('layout.appSwitcher.searchApps', { defaultValue: 'Search apps…' });
  const platformLabel = t('workbench.allApps.platform', { defaultValue: 'Platform' });
  return (
    <div className="flex min-h-0 flex-col" data-testid="workbench-all-apps-panel">
      <div className="shrink-0 p-2">
        <Input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown}
          placeholder={searchLabel}
          aria-label={searchLabel}
          data-testid="workbench-all-apps-search"
          className="h-9"
        />
      </div>
      <div ref={gridRef} onKeyDown={onGridKeyDown} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {product.length > 0 && renderGroup(product, 0, 'workbench-all-apps-product')}
        {platform.length > 0 && (
          <section aria-labelledby="workbench-all-apps-platform-title" className={cn(product.length > 0 && 'mt-2 border-t pt-2')}>
            <h3 id="workbench-all-apps-platform-title" className="px-1.5 pb-1 text-xs font-medium text-muted-foreground">
              {platformLabel}
            </h3>
            {renderGroup(platform, platformRowStart, 'workbench-all-apps-platform')}
          </section>
        )}
        {product.length === 0 && platform.length === 0 && (
          <p className="px-1.5 py-3 text-sm text-muted-foreground" data-testid="workbench-all-apps-empty">
            {nothingOffered || !query.trim()
              ? t('workbench.dock.empty', { defaultValue: 'No apps have been set up for you yet' })
              : t('layout.appSwitcher.noAppsMatch', { defaultValue: 'No apps match' })}
          </p>
        )}
        {doors.length > 0 && (
          <ul className="mt-2 flex flex-col gap-0.5 border-t pt-2" data-testid="workbench-all-apps-add">
            {doors.map((door, index) => (
              <li key={door.key}>
                <Link
                  to={door.to}
                  onClick={(e) => {
                    addAppEntryClick(door)?.(e);
                    onNavigate?.();
                  }}
                  {...{ [CELL_ATTR]: `${doorRowStart + index}:0` }}
                  data-testid={`workbench-all-apps-add-${door.key}`}
                  className="flex min-h-9 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11"
                >
                  <door.icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate">{door.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export interface WorkbenchAllAppsPanelProps extends Omit<WorkbenchAllAppsPanelContentProps, 'onNavigate' | 'autoFocusSearch' | 'toLastPage'> {
  /** The element that opens the panel (the Dock's 「All apps」 tile). */
  children: React.ReactElement;
  /** `auto` (default): the sheet below 768 px, else the popover. */
  variant?: 'auto' | 'popover' | 'sheet';
}

/**
 * The 「All apps」 panel around the element that opens it: a popover from
 * 768 px up, a bottom sheet on a phone, or the one `variant` names.
 */
export function WorkbenchAllAppsPanel({ children, variant = 'auto', ...content }: WorkbenchAllAppsPanelProps) {
  const { t } = useObjectTranslation();
  const phone = usePhoneViewport();
  const [open, setOpen] = React.useState(false);
  const close = () => setOpen(false);
  const title = t('workbench.dock.allApps', { defaultValue: 'All apps' });
  const asSheet = variant === 'sheet' || (variant === 'auto' && phone);

  if (asSheet) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{children}</SheetTrigger>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          // A tap opened it: no on-screen keyboard over the grid until the
          // person taps the search field.
          onOpenAutoFocus={(event) => event.preventDefault()}
          data-testid="workbench-all-apps-sheet"
          className="flex max-h-[85vh] flex-col gap-0 rounded-t-2xl p-0"
        >
          <div className="flex h-12 shrink-0 items-center justify-center px-14">
            <SheetTitle className="text-base font-medium">{title}</SheetTitle>
          </div>
          <WorkbenchAllAppsPanelContent {...content} onNavigate={close} autoFocusSearch={false} />
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        // Kept clear of the window edge when the tile sits near it.
        collisionPadding={16}
        aria-label={title}
        role="dialog"
        // The content focuses its own search field.
        onOpenAutoFocus={(event) => event.preventDefault()}
        data-testid="workbench-all-apps-popover"
        className="flex max-h-[min(70vh,32rem)] w-[26.5rem] max-w-[calc(100vw-2rem)] flex-col p-0"
      >
        <WorkbenchAllAppsPanelContent {...content} onNavigate={close} autoFocusSearch toLastPage />
      </PopoverContent>
    </Popover>
  );
}
