// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which content favorites a sidebar lists, and the full favorites list
 * (objectstack#39946, objectstack#39947).
 *
 * A business app's sidebar lists the content favorites that belong to it: the
 * app its stored address names (`favoriteOwner`, objectstack#39945), plus those
 * owned by no app because their address names none (a conversation's `/ai…`), at
 * most {@link SIDEBAR_FAVORITE_ROWS}. The starred menu items of that app are its
 * menu's own pinned section and are not listed here. The workbench's sidebar
 * lists no content favorite: it lists every app's starred menu items
 * (`workbenchMenuFavorites`, objectstack#47342).
 *
 * The favorites a sidebar does not list are reached from its last row, 「全部收藏」:
 * grouped by the app each belongs to, with the count against the cap. In a
 * business app it holds the content favorites; in the workbench the starred
 * menu items too. Each row has a tile in the colour of its app
 * (`WorkbenchRecentTile`), its name, its kind, and why it opens nothing where it
 * does not; a favorite owned by no app draws the neutral tile.
 *
 * @module
 */

import * as React from 'react';
import { NavTargetLink } from '@object-ui/layout';
import { List, X } from 'lucide-react';
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  SidebarMenuButton,
  SidebarMenuItem,
  cn,
} from '@object-ui/components';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { MAX_FAVORITES, MAX_NAV_PINS, type FavoriteItem } from '../context/FavoritesProvider.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { metadataTypeSettled } from '../hooks/useObjectPresence.js';
import { useNavTargetIcon } from '../hooks/useNavTargetIcon.js';
import { useObjectRecordNoun } from '../hooks/useNavTargetLabel.js';
import { useServedAppLabel, type ServedAppSource } from '../hooks/useServedAppLabel.js';
import type { RecentObjectReading } from '../console/home/readRecentObjects.js';
import { recentItemTypeLabel } from '../console/home/recentItemTypeLabel.js';
import { matchAppBySegment } from '../utils/appRoute.js';
import { timeAgo } from '../utils/relativeTime.js';
import { favoriteAppSegment, favoriteOwner, type FavoriteOwnerApp } from './favoriteOwner.js';
import { CONTENT_KIND_ICON, favoriteItemObject } from './contentItemTile.js';
import { WorkbenchRecentTile } from './workbenchRecentRow.js';
import type { AppTileApp } from './appTileColors.js';

/** How many favorites a sidebar lists; the rest are reached from the full list. */
export const SIDEBAR_FAVORITE_ROWS = 8;

/** From this many content favorites on, a business app's sidebar offers the full list. */
export const ALL_FAVORITES_ENTRY_FROM = 15;

/**
 * The content favorites a business app's sidebar lists, in the store's order, at most
 * {@link SIDEBAR_FAVORITE_ROWS}.
 *
 * @param apps The apps a favorite's address resolves against: the enabled ones
 *   (`active !== false`), the list `activeApp` was matched in.
 * @param activeApp The app the sidebar draws.
 */
export function sidebarContentFavorites<T extends FavoriteOwnerApp>(
  favorites: readonly FavoriteItem[],
  apps: readonly T[] | null | undefined,
  activeApp: T | null | undefined,
): FavoriteItem[] {
  return favorites
    .filter((f) => f.type !== 'nav' && favoriteBelongsToApp(f, apps, activeApp))
    .slice(0, SIDEBAR_FAVORITE_ROWS);
}

/**
 * Whether a business app's sidebar ends its Favorites with the 「全部收藏」 row
 * (objectstack#39947): when the row cap hides some of the favorites it would
 * list, or when the member holds {@link ALL_FAVORITES_ENTRY_FROM} or more. The
 * workbench has it whenever there is a favorite of any kind.
 */
export function allFavoritesEntryShown<T extends FavoriteOwnerApp>(
  favorites: readonly FavoriteItem[],
  apps: readonly T[] | null | undefined,
  activeApp: T | null | undefined,
): boolean {
  const content = favorites.filter((f) => f.type !== 'nav');
  if (content.length >= ALL_FAVORITES_ENTRY_FROM) return true;
  return content.filter((f) => favoriteBelongsToApp(f, apps, activeApp)).length > SIDEBAR_FAVORITE_ROWS;
}

/** One group of the full favorites list. */
export interface FavoriteGroup<T> {
  /** Stable among the groups of one list. */
  key: string;
  /** The app the group's favorites belong to; `undefined` for the last two groups. */
  app: T | undefined;
  /** The favorites naming an app the member can no longer open. */
  unavailable: boolean;
  items: FavoriteItem[];
}

/**
 * The content favorites grouped by the app they belong to, in the order of
 * `apps` (the enabled ones), each group in the store's order; then those
 * naming an app the member can no longer open; then those owned by no app.
 * A starred menu item is in it only where `navReading` places it (the
 * workbench's list, objectstack#47342).
 */
export function groupFavoritesByApp<T extends FavoriteOwnerApp>(
  favorites: readonly FavoriteItem[],
  apps: readonly T[],
  appsSettled: boolean,
  navReading?: (favorite: FavoriteItem) => FavoriteAppReading<T> | undefined,
): FavoriteGroup<T>[] {
  const byApp = new Map<T, FavoriteItem[]>();
  const unavailable: FavoriteItem[] = [];
  const unowned: FavoriteItem[] = [];
  for (const favorite of favorites) {
    const reading = favorite.type === 'nav' ? navReading?.(favorite) : favoriteAppReading(favorite, apps, appsSettled);
    if (!reading) continue;
    if (reading.app) byApp.set(reading.app, [...(byApp.get(reading.app) ?? []), favorite]);
    else (reading.unavailable ? unavailable : unowned).push(favorite);
  }
  const groups: FavoriteGroup<T>[] = [];
  apps.forEach((app, index) => {
    const items = byApp.get(app);
    if (items) groups.push({ key: `app:${index}`, app, unavailable: false, items });
  });
  if (unavailable.length > 0) groups.push({ key: 'unavailable', app: undefined, unavailable: true, items: unavailable });
  if (unowned.length > 0) groups.push({ key: 'unowned', app: undefined, unavailable: false, items: unowned });
  return groups;
}

/**
 * Whether a business app's sidebar lists `favorite`: it belongs to
 * `activeApp`, or its address names no app at all. An address naming an app
 * that does not resolve belongs to none of the others either.
 */
export function favoriteBelongsToApp<T extends FavoriteOwnerApp>(
  favorite: Pick<FavoriteItem, 'href' | 'type'>,
  apps: readonly T[] | null | undefined,
  activeApp: T | null | undefined,
): boolean {
  if (favoriteAppSegment(favorite.href ?? '') === undefined) return true;
  return !!activeApp && favoriteOwner(favorite, apps) === activeApp;
}

/** Where a favorite stands against the apps the member can open. */
export interface FavoriteAppReading<T> {
  /** The app it belongs to, or `undefined` (unowned, or its app unavailable). */
  app: T | undefined;
  /** Its address names an app the member can no longer open. */
  unavailable: boolean;
}

/**
 * The app `favorite` belongs to among `apps` (the enabled ones), and whether
 * its address names one that is not there. Until the app list has settled
 * nothing reads unavailable.
 */
export function favoriteAppReading<T extends FavoriteOwnerApp>(
  favorite: Pick<FavoriteItem, 'href' | 'type'>,
  apps: readonly T[] | null | undefined,
  appsSettled: boolean,
): FavoriteAppReading<T> {
  const segment = favorite.type === 'nav' ? undefined : favoriteAppSegment(favorite.href ?? '');
  if (segment === undefined) return { app: undefined, unavailable: false };
  const app = matchAppBySegment(apps, segment);
  return { app, unavailable: !app && appsSettled };
}

/** What a content favorite's row in the full list draws. */
export interface CompactFavoriteFace {
  /** The app whose colour the tile takes, or `undefined` for the neutral tile. */
  app: AppTileApp | undefined;
  /** A Lucide name: the favorite's own, its object's, else its kind's. */
  icon: string;
  /** The favorite's app can no longer be opened. */
  unavailable: boolean;
  /** Why the row opens nothing (its app is unavailable), else `undefined`. */
  note?: string;
  /** The favorite's kind (a record's object), for an available row. */
  kind?: string;
  /** Full name · kind · app · starred; full name · note for an unavailable row. */
  tooltip: string;
}

/** What a starred menu item draws, in the workbench's rows and in its full list (objectstack#47342). */
export interface NavFavoriteFace {
  /** The app whose colour the tile takes, or `undefined` for the neutral tile. */
  app: AppTileApp | undefined;
  /** The app it is listed under in the full list, as the app list holds it. */
  groupApp: FavoriteOwnerApp | undefined;
  /** It names an app the member can no longer open. */
  appMissing: boolean;
  /** A Lucide name: the entry's own, its object's, else its kind's. */
  icon: string;
  /** The entry's own current label. */
  label: string;
  /** 「菜单项」. */
  kind: string;
  /** Why it opens nothing here, else `undefined`. */
  note?: string;
  /** Its entry or its app is gone: the row is dimmed. */
  dimmed: boolean;
  /** Where it goes; `undefined` for one that opens nothing here or runs something. */
  href?: string;
  /** `href` opens in a new tab. */
  external: boolean;
  /** Runs an `action` entry of the workbench's own menu. */
  onRun?: () => void;
  tooltip: string;
}

/**
 * `(favorite) =>` its row's face, read against `apps` (the enabled
 * ones). `objectReading` is the sidebar's one presence read of the objects its
 * rows name: an object not answered `read` is asked nothing by name.
 */
export function useCompactFavoriteFace(
  apps: readonly FavoriteOwnerApp[],
  objectReading: (name: string) => RecentObjectReading,
): (favorite: FavoriteItem) => CompactFavoriteFace {
  const { t } = useObjectTranslation();
  const displayLocale = useDisplayLocale();
  const { getTypeStatus } = useMetadata();
  const appsSettled = metadataTypeSettled(getTypeStatus?.('app'));
  const targetIcon = useNavTargetIcon();
  // A record favourite's kind is what ONE record of its object is called, the
  // singular — not the object rung of the navigation ladder, which names the
  // object's list (objectstack#40629).
  const recordNoun = useObjectRecordNoun();
  const { appLabel } = useServedAppLabel();
  return (favorite) => {
    const { app, unavailable } = favoriteAppReading(favorite, apps, appsSettled);
    const objectName = favoriteItemObject(favorite);
    const objectRead = !!objectName && objectReading(objectName) === 'read';
    const objectTarget = objectName ? ({ kind: 'object', objectName } as const) : undefined;
    const icon =
      favorite.icon ??
      (objectRead && objectTarget ? targetIcon(objectTarget) : undefined) ??
      CONTENT_KIND_ICON[favorite.type] ??
      'file';
    if (unavailable) {
      const note = t('sidebar.appUnavailable', { defaultValue: 'App unavailable' });
      return { app: undefined, icon, unavailable, note, tooltip: `${favorite.label} · ${note}` };
    }
    const kind =
      favorite.type === 'record' && objectRead && objectTarget
        ? recordNoun(objectName) ?? recentItemTypeLabel(t, favorite.type)
        : recentItemTypeLabel(t, favorite.type);
    const starred = timeAgo(favorite.favoritedAt, displayLocale);
    const tooltip = [
      favorite.label,
      kind,
      app ? appLabel(app as unknown as ServedAppSource) : undefined,
      starred ? t('sidebar.starredWhen', { defaultValue: 'Starred {{time}}', time: starred }) : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    return { app: app as AppTileApp | undefined, icon, unavailable, kind, tooltip };
  };
}

/**
 * The sidebar button classes an inert favorite row adds: one that opens
 * nothing (its app is unavailable, or its conversation is gone) and says why
 * in its tooltip.
 *
 * Such a row carries `aria-disabled`, so a screen reader announces it
 * unavailable. The shared sidebar button reads that attribute as
 * `aria-disabled:pointer-events-none`, which would also stop the mouse: the
 * row is its own tooltip trigger, so the hover that opens the tooltip never
 * reaches it and only keyboard focus shows why the row is dimmed. Passed as the
 * button's `className`, these replace that class (the button merges its
 * classes), so the pointer reaches the row again. Its own click handler and
 * {@link preventInertRowAuxClick} keep it opening nothing.
 */
export const INERT_FAVORITE_ROW_BUTTON_CLASS = 'aria-disabled:pointer-events-auto aria-disabled:cursor-default';

/** A middle click on an inert row opens nothing either (no new tab). */
export function preventInertRowAuxClick(event: React.MouseEvent) {
  event.preventDefault();
}

export interface AllFavoritesEntryProps {
  /** The store's favorites; the starred menu items are listed only with `navFace`. */
  favorites: readonly FavoriteItem[];
  /** The enabled apps, in the order their groups take. */
  apps: readonly FavoriteOwnerApp[];
  /** A content favorite's face ({@link useCompactFavoriteFace}). */
  face: (favorite: FavoriteItem) => CompactFavoriteFace;
  /**
   * The workbench's list (objectstack#47342): a starred menu item's face. The
   * list then holds those too, and its header counts each kind against its cap.
   */
  navFace?: (favorite: FavoriteItem) => NavFavoriteFace | undefined;
  onRemove: (id: string) => void;
  /** A row's own click before the list closes (a conversation opens in the drawer). */
  onOpen?: (favorite: FavoriteItem, event: React.MouseEvent) => void;
  /** The list opened or closed. */
  onOpenChange?: (open: boolean) => void;
  /** Why a row opens nothing though its app is there (its conversation is gone). */
  goneNote?: (favorite: FavoriteItem) => string | undefined;
  isMobile?: boolean;
}

/**
 * The Favorites section's last row, 「全部收藏」, and the list it opens
 * (objectstack#39947): a popover beside the sidebar on a desktop, a sheet from
 * the bottom on a phone. The list holds every content favorite, and in the
 * workbench every starred menu item, grouped by {@link groupFavoritesByApp},
 * each row with its name, its kind and a remove control; its header reads the
 * count against the cap, 「收藏 n/20」, one count for each kind it holds.
 */
export function AllFavoritesEntry({
  favorites,
  apps,
  face,
  navFace,
  onRemove,
  onOpen,
  onOpenChange,
  goneNote,
  isMobile = false,
}: AllFavoritesEntryProps) {
  const { t } = useObjectTranslation();
  const { getTypeStatus } = useMetadata();
  const appsSettled = metadataTypeSettled(getTypeStatus?.('app'));
  const { appLabel } = useServedAppLabel();
  const [open, setOpenState] = React.useState(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const entryLabel = t('sidebar.allFavorites', { defaultValue: 'All favorites' });
  const title = t('console.nav.favorites', { defaultValue: 'Favorites' });
  const navCount = favorites.filter((f) => f.type === 'nav').length;
  const count = favorites.length - navCount;
  const groups = open
    ? groupFavoritesByApp(favorites, apps, appsSettled, (favorite) => {
        const nav = navFace?.(favorite);
        return nav && { app: nav.groupApp, unavailable: nav.appMissing };
      })
    : [];
  const groupLabel = (group: FavoriteGroup<FavoriteOwnerApp>) =>
    group.app
      ? appLabel(group.app as unknown as ServedAppSource)
      : group.unavailable
        ? t('sidebar.appUnavailable', { defaultValue: 'App unavailable' })
        : t('sidebar.favoritesUnowned', { defaultValue: 'Other' });

  const header = (titleNode: React.ReactNode) => (
    <div className={cn('flex items-baseline gap-2 border-b px-3 py-2', isMobile && 'pe-12')}>
      {titleNode}
      {navFace && (
        <FavoritesCount testId="all-favorites-nav-count" count={navCount} max={MAX_NAV_PINS} label={t('sidebar.favoriteMenuItems', { defaultValue: 'Menu items' })} />
      )}
      <FavoritesCount
        testId="all-favorites-count"
        count={count}
        max={MAX_FAVORITES}
        label={navFace ? t('sidebar.favoriteContent', { defaultValue: 'Content' }) : undefined}
      />
    </div>
  );
  const body = (
    <div className={cn('overflow-y-auto p-1', isMobile ? 'max-h-[70vh]' : 'max-h-[min(70vh,32rem)]')}>
      {groups.map((group) => {
        const label = groupLabel(group);
        return (
          <section key={group.key} aria-label={label} data-testid="all-favorites-group">
            <h3 className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{label}</h3>
            <ul>
              {group.items.map((favorite) => (
                <AllFavoritesRow
                  key={favorite.id}
                  favorite={favorite}
                  face={navFace?.(favorite) ?? contentRowFace(favorite, face(favorite), goneNote?.(favorite))}
                  onOpen={(event) => {
                    onOpen?.(favorite, event);
                    setOpen(false);
                  }}
                  onRemove={() => onRemove(favorite.id)}
                  isMobile={isMobile}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
  const trigger = (
    <SidebarMenuButton data-testid="all-favorites-entry" aria-haspopup="dialog" className="text-muted-foreground">
      <List className="h-4 w-4" aria-hidden />
      <span className="truncate">{entryLabel}</span>
    </SidebarMenuButton>
  );

  return (
    <SidebarMenuItem>
      {isMobile ? (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>{trigger}</SheetTrigger>
          <SheetContent side="bottom" aria-describedby={undefined} data-testid="all-favorites-list" className="gap-0 p-0">
            {header(<SheetTitle className="text-sm font-medium">{title}</SheetTitle>)}
            {body}
          </SheetContent>
        </Sheet>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent
            side="right"
            align="end"
            sideOffset={8}
            aria-label={title}
            data-testid="all-favorites-list"
            className="w-80 p-0"
          >
            {header(<h2 className="text-sm font-medium">{title}</h2>)}
            {body}
          </PopoverContent>
        </Popover>
      )}
    </SidebarMenuItem>
  );
}

/** One kind's count against its cap, with the kind's name where the list holds two. */
function FavoritesCount({ testId, count, max, label }: { testId: string; count: number; max: number; label?: string }) {
  return (
    <span
      data-testid={testId}
      className={cn('whitespace-nowrap text-xs tabular-nums text-muted-foreground', count >= max && 'font-medium text-foreground')}
    >
      {label ? `${label} ` : null}
      {`${count}/${max}`}
    </span>
  );
}

/** What a row of the full list draws, of either kind of favorite. */
type FavoriteRowFace = Pick<NavFavoriteFace, 'app' | 'icon' | 'label' | 'kind' | 'note' | 'dimmed' | 'href' | 'external' | 'onRun' | 'tooltip'>;

function contentRowFace(favorite: FavoriteItem, face: CompactFavoriteFace, goneNote: string | undefined): FavoriteRowFace {
  // Opens nothing: its app is unavailable, or its conversation is gone.
  const note = face.note ?? goneNote;
  return {
    app: face.app,
    icon: face.icon,
    label: favorite.label,
    kind: note ? '' : (face.kind ?? ''),
    note,
    dimmed: face.unavailable,
    href: note ? undefined : favorite.href,
    external: false,
    tooltip: note ? `${favorite.label} · ${note}` : face.tooltip,
  };
}

/** One row of the full favorites list: the tile, the name over its kind, and a remove control. */
function AllFavoritesRow({
  favorite,
  face,
  onOpen,
  onRemove,
  isMobile,
}: {
  favorite: FavoriteItem;
  face: FavoriteRowFace;
  onOpen: (event: React.MouseEvent) => void;
  onRemove: () => void;
  isMobile: boolean;
}) {
  const { t } = useObjectTranslation();
  const { note, href, onRun } = face;
  const content = (
    <>
      <WorkbenchRecentTile app={face.app} icon={face.icon} size={isMobile ? 'md' : 'sm'} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{face.label}</span>
        <span className="block truncate text-xs text-muted-foreground">{[face.kind, note].filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
  const rowClass = 'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm';
  const opensClass = cn(rowClass, 'outline-none focus-visible:ring-2 focus-visible:ring-ring');
  return (
    <li
      data-testid="all-favorites-row"
      data-favorite-id={favorite.id}
      data-unavailable={note ? true : undefined}
      className="flex items-center gap-1 rounded-md hover:bg-accent"
    >
      {href && face.external ? (
        <a href={href} target="_blank" rel="noopener noreferrer" title={face.tooltip} onClick={onOpen} className={opensClass}>
          {content}
        </a>
      ) : href ? (
        <NavTargetLink to={href} title={face.tooltip} onClick={onOpen} className={opensClass}>
          {content}
        </NavTargetLink>
      ) : onRun ? (
        <button
          type="button"
          title={face.tooltip}
          onClick={(event) => {
            onOpen(event);
            onRun();
          }}
          className={opensClass}
        >
          {content}
        </button>
      ) : (
        <span title={face.tooltip} className={cn(rowClass, face.dimmed ? 'opacity-50' : note && 'text-muted-foreground')}>
          {content}
        </span>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onRemove}
        aria-label={t('sidebar.removeFromFavorites', { defaultValue: 'Remove {{name}} from favorites', name: face.label })}
        className={cn('shrink-0 text-muted-foreground hover:text-foreground', isMobile ? 'h-10 w-10' : 'h-7 w-7')}
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </Button>
    </li>
  );
}
