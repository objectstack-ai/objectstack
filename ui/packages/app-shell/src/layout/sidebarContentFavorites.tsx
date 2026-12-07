// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which favorites a sidebar lists, and the workbench's compact favorite row
 * (objectstack#39946).
 *
 * A business app's sidebar lists the favorites that belong to it: the app its
 * stored address names (`favoriteOwner`, objectstack#39945), plus those owned
 * by no app because their address names none (a conversation's `/ai…`). The
 * workbench is the cross-app place: its sidebar lists every app's. Either way
 * at most {@link SIDEBAR_FAVORITE_ROWS}; nav pins are the menu's own and are
 * never listed here.
 *
 * In the workbench each row is compact, one line: a tile and the favorite's
 * name. The tile draws the favorite's icon (its object's, else its kind's) in
 * the colour of the app it belongs to (`WorkbenchRecentTile`, the face the
 * app's own icon tile has), so the colour says which app a row is from; a
 * favorite owned by no app draws the neutral tile. What the row leaves out is
 * in its tooltip: the full name, the kind (a record's object), the app and
 * when it was starred. A favorite whose address names an app the member can no
 * longer open is drawn dimmed, opens nothing, and its tooltip says the app is
 * unavailable.
 *
 * @module
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { SidebarMenuButton, cn } from '@object-ui/components';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import type { FavoriteItem } from '../context/FavoritesProvider.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { metadataTypeSettled } from '../hooks/useObjectPresence.js';
import { useNavTargetIcon } from '../hooks/useNavTargetIcon.js';
import { useNavTargetLabel } from '../hooks/useNavTargetLabel.js';
import { useServedAppLabel, type ServedAppSource } from '../hooks/useServedAppLabel.js';
import type { RecentObjectReading } from '../console/home/readRecentObjects.js';
import { recentItemTypeLabel } from '../console/home/recentItemTypeLabel.js';
import { matchAppBySegment } from '../utils/appRoute.js';
import { timeAgo } from '../utils/relativeTime.js';
import { favoriteAppSegment, favoriteOwner, type FavoriteOwnerApp } from './favoriteOwner.js';
import { CONTENT_KIND_ICON, favoriteItemObject } from './contentItemTile.js';
import { WorkbenchRecentTile } from './workbenchRecentRow.js';
import type { AppTileApp } from './appTileColors.js';
import type { FavoriteRowDragProps } from './SortableFavoriteRows.js';

/** How many favorites a sidebar lists; the rest are reached from the full list. */
export const SIDEBAR_FAVORITE_ROWS = 8;

/**
 * The content favorites a sidebar lists, in the store's order, at most
 * {@link SIDEBAR_FAVORITE_ROWS}.
 *
 * @param apps The apps a favorite's address resolves against: the enabled ones
 *   (`active !== false`), the list `activeApp` was matched in.
 * @param activeApp The app the sidebar draws.
 * @param aggregate The workbench: every app's favorites, not only `activeApp`'s.
 */
export function sidebarContentFavorites<T extends FavoriteOwnerApp>(
  favorites: readonly FavoriteItem[],
  apps: readonly T[] | null | undefined,
  activeApp: T | null | undefined,
  aggregate: boolean,
): FavoriteItem[] {
  return favorites
    .filter((f) => f.type !== 'nav')
    .filter((f) => aggregate || favoriteBelongsToApp(f, apps, activeApp))
    .slice(0, SIDEBAR_FAVORITE_ROWS);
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

/** What a compact favorite row draws. */
export interface CompactFavoriteFace {
  /** The app whose colour the tile takes, or `undefined` for the neutral tile. */
  app: AppTileApp | undefined;
  /** A Lucide name: the favorite's own, its object's, else its kind's. */
  icon: string;
  /** The favorite's app can no longer be opened. */
  unavailable: boolean;
  /** Why the row opens nothing (its app is unavailable), else `undefined`. */
  note?: string;
  /** Full name · kind · app · starred; full name · note for an unavailable row. */
  tooltip: string;
}

/**
 * `(favorite) =>` its compact row's face, read against `apps` (the enabled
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
  const targetLabel = useNavTargetLabel({ byName: true });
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
        ? targetLabel(objectTarget) ?? recentItemTypeLabel(t, favorite.type)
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
    return { app: app as AppTileApp | undefined, icon, unavailable, tooltip };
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

export interface CompactFavoriteButtonProps {
  favorite: FavoriteItem;
  face: CompactFavoriteFace;
  /** A drag handle's props, on a row the user can reorder. */
  drag?: FavoriteRowDragProps;
  /** The row's own click (a conversation opens in the drawer). */
  onClick?: (event: React.MouseEvent) => void;
  /**
   * Why the row is struck through: its conversation is gone. Its tooltip is
   * then the full name and this note.
   */
  goneNote?: string;
  isMobile?: boolean;
}

/**
 * The compact row's button: the app-coloured tile and the name, one line.
 * Its tooltip shows in the open sidebar too, since the row carries no trail.
 */
export function CompactFavoriteButton({ favorite, face, drag, onClick, goneNote, isMobile = false }: CompactFavoriteButtonProps) {
  const { unavailable } = face;
  const note = face.note ?? goneNote;
  return (
    <SidebarMenuButton
      asChild
      tooltip={{ children: note ? `${favorite.label} · ${note}` : face.tooltip, hidden: isMobile }}
      className={note ? INERT_FAVORITE_ROW_BUTTON_CLASS : undefined}
    >
      <Link
        to={favorite.href}
        {...(drag ?? {})}
        onClick={unavailable ? (event) => event.preventDefault() : onClick}
        onAuxClick={note ? preventInertRowAuxClick : undefined}
        aria-disabled={note ? true : undefined}
        data-testid="workbench-favorite-row"
        data-favorite-type={favorite.type}
        data-unavailable={note ? true : undefined}
        className={cn(
          unavailable && 'opacity-50',
          !unavailable && goneNote && 'text-muted-foreground line-through decoration-muted-foreground/60',
        )}
      >
        <WorkbenchRecentTile app={face.app} icon={face.icon} size={isMobile ? 'md' : 'sm'} />
        <span className="truncate">{favorite.label}</span>
        {note ? <span className="sr-only">{`(${note})`}</span> : null}
      </Link>
    </SidebarMenuButton>
  );
}
