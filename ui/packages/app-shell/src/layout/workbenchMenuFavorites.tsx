// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The menu items a member starred, as the workbench lists them
 * (objectstack#47342).
 *
 * The workbench's Favorites are shortcuts into every app: its sidebar lists the
 * starred menu items of all of them, and no content favorite. A row is one
 * compact line, a tile in the owning app's colour with the entry's own icon and
 * the entry's own current label (the label stored with the pin is never drawn
 * there). The rows keep the pins' order, which the member drags, and stop at
 * {@link SIDEBAR_FAVORITE_ROWS}; 「全部收藏」 after them holds everything.
 *
 * A row is drawn only for an entry the member is shown in that app: it exists
 * there and passes the app menu's own gates (`useNavMemberGates`, the object
 * read, the doc target). An `action` entry, an entry whose record its own
 * binding names (`{data}`), and a pin that names no app work in their own app
 * alone, so only that app's sidebar lists them. What the sidebar leaves out,
 * 「全部收藏」 still shows, with the reason and a remove control.
 *
 * An answer that is not in yet is never drawn as a refusal: such a pin is
 * `pending`, in neither place marked gone.
 *
 * @module
 */

import * as React from 'react';
import { useAuth } from '@object-ui/auth';
import { SidebarMenuButton, SidebarMenuItem } from '@object-ui/components';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import {
  NavTargetLink,
  hasVisibleNavigationItems,
  navRecordIdReadsData,
  resolveHref,
  resolveNavItemIcon,
  resolveNavItemLabel,
} from '@object-ui/layout';
import type { NavigationEntryItem, NavigationItem } from '@object-ui/types';
import type { FavoriteItem } from '../context/FavoritesProvider.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { isAiServiceNavItem, useAiServiceState } from '../hooks/useAiService.js';
import { useNavDocTargetCheck } from '../hooks/useNavDocTargetCheck.js';
import { useNavMemberGates } from '../hooks/useNavMemberGates.js';
import { useNavTargetIcon } from '../hooks/useNavTargetIcon.js';
import { useNavTargetLabel } from '../hooks/useNavTargetLabel.js';
import { metadataTypeSettled } from '../hooks/useObjectPresence.js';
import { useServedAppLabel, type ServedAppSource } from '../hooks/useServedAppLabel.js';
import type { RecentObjectReading } from '../console/home/readRecentObjects.js';
import { recentItemTypeLabel } from '../console/home/recentItemTypeLabel.js';
import { isSwitchedOn } from '../console/workbenchApp.js';
import { appAddressSegment } from '../utils/appRoute.js';
import { withoutUnreadableObjectEntries } from '../utils/navObjectReadGate.js';
import { timeAgo } from '../utils/relativeTime.js';
import { menuAreasOnAppAddress } from './appAreas.js';
import type { AppTileApp } from './appTileColors.js';
import { CONTENT_KIND_ICON } from './contentItemTile.js';
import { navPinOwner, type FavoriteOwnerApp } from './favoriteOwner.js';
import { AllFavoritesEntry, SIDEBAR_FAVORITE_ROWS, type AllFavoritesEntryProps, type NavFavoriteFace } from './sidebarContentFavorites.js';
import { SidebarItemMenu, sidebarItemDesignPath } from './SidebarItemMenu.js';
import { declaredSelectorIds } from '../views/navUnknownName.js';
import { SortableFavoriteRows, type FavoriteRowDragProps } from './SortableFavoriteRows.js';
import { WorkbenchRecentTile } from './workbenchRecentRow.js';

/** A stored pin and where its entry sits, before the member's gates are asked. */
export interface LocatedNavPin<T extends FavoriteOwnerApp = FavoriteOwnerApp> {
  favorite: FavoriteItem;
  /** The app the entry belongs to; `undefined` when the pin names none, or one that cannot be opened. */
  app: T | undefined;
  /** The pin names an app that is not among the ones that can be opened. */
  appMissing: boolean;
  /**
   * Every place the entry holds in the app's menu, each from its outermost
   * group down to the entry. For a pin that names no app: its places in the
   * one app that has an entry of its id, for its name alone.
   */
  places: NavigationItem[][];
}

/** Every path to an entry with the id `navId` in `items`, from its outermost group down. */
function placesOf(items: readonly NavigationItem[] | undefined, navId: string): NavigationItem[][] {
  return (items ?? []).flatMap((item) => {
    if (!item) return [];
    const children = item.type === 'separator' ? undefined : item.children;
    const below = placesOf(children, navId).map((place) => [item, ...place]);
    return item.id === navId && item.type !== 'group' && item.type !== 'separator' ? [[item], ...below] : below;
  });
}

/**
 * Where each starred menu item sits among `apps` (the metadata list), in the
 * pins' order.
 *
 * @param workbench The workbench as `apps` holds it, and the entries its menu
 *   draws (`menu`): the console's own among them, which no app serves.
 */
export function locateNavPins<T extends FavoriteOwnerApp>(
  favorites: readonly FavoriteItem[],
  apps: readonly T[],
  workbench: { app: T; menu: readonly NavigationItem[] },
): LocatedNavPin<T>[] {
  const pins = favorites.filter((f) => f.type === 'nav' && !!f.navId && f.pinned !== false);
  if (pins.length === 0) return [];
  const menus = new Map<T, readonly NavigationItem[]>([[workbench.app, workbench.menu]]);
  const menuOf = (app: T) => {
    let menu = menus.get(app);
    if (!menu) {
      menu = menuAreasOnAppAddress(apps, app as Parameters<typeof menuAreasOnAppAddress>[1]).flatMap((area) => area.navigation ?? []);
      menus.set(app, menu);
    }
    return menu;
  };
  return pins.map((favorite) => {
    const navId = favorite.navId!;
    const owner = navPinOwner(favorite, apps);
    if (owner.segment !== undefined) {
      const app = owner.app && isSwitchedOn(owner.app) ? owner.app : undefined;
      return { favorite, app, appMissing: !app, places: app ? placesOf(menuOf(app), navId) : [] };
    }
    // It names no app: the workbench's own where its menu has the id, as every
    // app's sidebar reads such a pin.
    const own = placesOf(menuOf(workbench.app), navId);
    if (own.length > 0) return { favorite, app: workbench.app, appMissing: false, places: own };
    const holders = apps.filter(isSwitchedOn).map((app) => placesOf(menuOf(app), navId)).filter((places) => places.length > 0);
    return { favorite, app: undefined, appMissing: false, places: holders.length === 1 ? holders[0] : [] };
  });
}

/** The objects the pinned entries open, for the sidebar's one presence read. */
export function navPinObjectNames(pins: readonly LocatedNavPin[]): string[] {
  return pins.flatMap(({ places }) => {
    const entry = places[0]?.[places[0].length - 1];
    return entry?.type === 'object' && entry.objectName ? [entry.objectName] : [];
  });
}

/** What the workbench may do with a pin. */
type NavPinState =
  /** The member opens it here: a row of the sidebar. */
  | 'listed'
  /** It works in its own app's menu alone. */
  | 'ownApp'
  /** Its entry names a value that does not exist, so it opens nothing: not listed until the entry is corrected. */
  | 'unknownName'
  /** Its entry is gone, or not shown to this member. */
  | 'gone'
  /** Its app can no longer be opened. */
  | 'appMissing'
  /** An answer it waits for is not in. */
  | 'pending';

interface ReadNavPin extends LocatedNavPin {
  state: NavPinState;
  entry: NavigationEntryItem | undefined;
  href: string;
  external: boolean;
}

/** One place's branch alone, as a menu of one entry. */
function branchOf(place: readonly NavigationItem[]): NavigationItem {
  return place.reduceRight<NavigationItem | undefined>(
    (below, item) => ({ ...item, children: below ? [below] : undefined }) as NavigationItem,
    undefined,
  )!;
}

export interface WorkbenchFavoritesProps
  extends Pick<AllFavoritesEntryProps, 'favorites' | 'face' | 'onRemove' | 'onOpen' | 'onOpenChange' | 'goneNote'> {
  /** The metadata app list. */
  apps: readonly FavoriteOwnerApp[];
  workbench: FavoriteOwnerApp;
  pins: readonly LocatedNavPin[];
  /** The workbench's own menu is not answered in full yet. */
  menuPending: boolean;
  objectReading: (name: string) => RecentObjectReading;
  /** Runs an `action` entry of the workbench's own menu. */
  onAction: (item: NavigationItem) => void;
  /** Stores a new order of the rows, by favorite id. */
  onReorder: (ids: string[]) => void;
  isMobile?: boolean;
}

/**
 * The rows of the workbench's Favorites section: the starred menu items, then
 * 「全部收藏」. A pinned entry that binds an API value loads the binding's schema
 * on first use, which suspends; the boundary keeps that to these rows.
 */
export function WorkbenchFavorites(props: WorkbenchFavoritesProps) {
  return (
    <React.Suspense fallback={null}>
      <WorkbenchFavoriteRows {...props} />
    </React.Suspense>
  );
}

function WorkbenchFavoriteRows({
  favorites,
  face,
  onRemove,
  onOpen,
  onOpenChange,
  goneNote,
  apps,
  workbench,
  pins,
  menuPending,
  objectReading,
  onAction,
  onReorder,
  isMobile = false,
}: WorkbenchFavoritesProps) {
  const { t, language } = useObjectTranslation();
  const displayLocale = useDisplayLocale();
  const { appLabel } = useServedAppLabel();
  const { getTypeStatus } = useMetadata();
  const appsSettled = metadataTypeSettled(getTypeStatus?.('app'));
  const targetIcon = useNavTargetIcon();
  const targetLabel = useNavTargetLabel({ byName: true });
  const read = useReadNavPins({ pins, apps, workbench, appsSettled, menuPending });
  const itemKind = recentItemTypeLabel(t, 'nav');

  const faceOf = (pin: ReadNavPin): NavFavoriteFace => {
    const { favorite, entry, app, state } = pin;
    const objectRead = entry?.type === 'object' && !!entry.objectName && objectReading(entry.objectName) === 'read';
    // An object nobody has answered is served here is asked nothing by name.
    const mayAskTarget = entry?.type !== 'object' || objectRead;
    const label = entry
      ? resolveNavItemLabel(entry, t, mayAskTarget ? targetLabel : undefined, language)
      : favorite.label;
    const note =
      state === 'gone'
        ? t('sidebar.menuItemGone', { defaultValue: 'No longer in the app’s menu' })
        : state === 'ownApp'
          ? t('sidebar.menuItemOwnAppOnly', { defaultValue: 'Works only from its own app’s menu' })
          : state === 'appMissing'
            ? t('sidebar.appUnavailable', { defaultValue: 'App unavailable' })
            : undefined;
    const starred = timeAgo(favorite.favoritedAt, displayLocale);
    return {
      app: app as AppTileApp | undefined,
      groupApp: app,
      appMissing: state === 'appMissing',
      icon: (entry && resolveNavItemIcon(entry, objectRead ? targetIcon : undefined)) ?? CONTENT_KIND_ICON[entry?.type ?? ''] ?? 'file',
      label,
      kind: itemKind,
      note,
      dimmed: state === 'gone' || state === 'appMissing',
      href: state === 'listed' && entry?.type !== 'action' ? pin.href : undefined,
      external: pin.external,
      onRun: state === 'listed' && entry?.type === 'action' ? () => onAction(entry) : undefined,
      tooltip: [
        label,
        itemKind,
        app ? appLabel(app as unknown as ServedAppSource) : undefined,
        note ?? (starred ? t('sidebar.starredWhen', { defaultValue: 'Starred {{time}}', time: starred }) : undefined),
      ]
        .filter(Boolean)
        .join(' · '),
    };
  };
  const faces = new Map(read.map((pin) => [pin.favorite.id, faceOf(pin)]));

  // objectstack#47788 — kept in the store, and listed again once the entry is corrected.
  const unopenable = new Set(read.filter((pin) => pin.state === 'unknownName').map((pin) => pin.favorite.id));

  // One row per entry: a pin stored before pins recorded their app, and one
  // stored since, may be of the same one. Removing the row removes both.
  const entryKey = (pin: ReadNavPin) => `${apps.indexOf(pin.app!)}\n${pin.favorite.navId}`;
  const listed = read.filter((pin) => pin.state === 'listed');
  const rows = listed
    .filter((pin, index) => listed.findIndex((other) => entryKey(other) === entryKey(pin)) === index)
    .slice(0, SIDEBAR_FAVORITE_ROWS)
    .map((pin) => ({ id: pin.favorite.id, pin, face: faces.get(pin.favorite.id)! }));
  const removeRow = (row: ReadNavPin) => {
    for (const pin of listed) if (entryKey(pin) === entryKey(row)) onRemove(pin.favorite.id);
  };
  const renderRow = (row: (typeof rows)[number], drag?: FavoriteRowDragProps) => (
    <>
      <MenuFavoriteButton face={row.face} drag={drag} isMobile={isMobile} />
      <SidebarItemMenu
        label={row.face.label}
        href={row.face.href}
        external={row.face.external}
        isFavorite
        onToggleFavorite={() => removeRow(row.pin)}
        designPath={sidebarItemDesignPath(row.pin.entry!, row.pin.app)}
      />
    </>
  );

  return (
    <>
      {isMobile
        ? rows.map((row) => <SidebarMenuItem key={row.id}>{renderRow(row)}</SidebarMenuItem>)
        : rows.length > 0 && <SortableFavoriteRows items={rows} onReorder={onReorder} renderRow={renderRow} />}
      <AllFavoritesEntry
        favorites={favorites.filter((favorite) => !unopenable.has(favorite.id))}
        apps={apps.filter(isSwitchedOn)}
        face={face}
        navFace={(favorite) => faces.get(favorite.id)}
        onRemove={onRemove}
        onOpen={onOpen}
        onOpenChange={onOpenChange}
        goneNote={goneNote}
        isMobile={isMobile}
      />
    </>
  );
}

/**
 * Asks the member's gates about each located pin. The gates are those of the
 * app menus, over the pinned entries' branches alone: every app's are judged in
 * one pass, and only what those branches require is asked for.
 */
function useReadNavPins({
  pins,
  apps,
  workbench,
  appsSettled,
  menuPending,
}: {
  pins: readonly LocatedNavPin[];
  apps: readonly FavoriteOwnerApp[];
  workbench: FavoriteOwnerApp;
  appsSettled: boolean;
  menuPending: boolean;
}): ReadNavPin[] {
  const { user, activeOrganization } = useAuth();
  const branches = pins.flatMap((pin) => (pin.app ? pin.places.map(branchOf) : []));
  // A package id of its own: the gate then asks after these entries' required
  // objects, not after those of every app's menu.
  const gated = { _packageId: 'platform:favorites', navigation: branches };
  const { evaluateVisibility, checkPermission, checkCapability, can, readEntry, entryData } = useNavMemberGates(gated);
  const checkDocTarget = useNavDocTargetCheck([branches]);
  const gates = { evaluateVisibility, checkPermission, checkCapability, checkDocTarget, hasActionHandler: true };
  const templateContext = { currentUserId: user?.id ?? null, currentOrgId: activeOrganization?.id ?? null, entryData };
  // Studio withholds its AI-service entries where the deployment serves no AI.
  const isStudioAiEntry = (pin: LocatedNavPin, entry: unknown) => pin.app?.name === 'studio' && isAiServiceNavItem(entry);
  const aiAbsent = useAiServiceState({
    enabled: pins.some((pin) => pin.places.some((place) => isStudioAiEntry(pin, place[place.length - 1]))),
  }).absent;

  const shown = (place: NavigationItem[]) => {
    const [branch] = withoutUnreadableObjectEntries([branchOf(place)], can);
    // The branch answers for its groups; an entry under one that is not a
    // group is asked itself too.
    return (
      !!branch &&
      hasVisibleNavigationItems([branch], gates) &&
      withoutUnreadableObjectEntries(place.slice(-1), can).length > 0 &&
      hasVisibleNavigationItems(place.slice(-1), gates)
    );
  };

  return pins.map((pin): ReadNavPin => {
    const at = (state: NavPinState, place = pin.places[0], target?: { href: string; external: boolean }): ReadNavPin => ({
      ...pin,
      state,
      entry: place?.[place.length - 1] as NavigationEntryItem | undefined,
      href: target?.href ?? '',
      external: target?.external ?? false,
    });
    const { app } = pin;
    if (!app) {
      if (pin.appMissing) return at(appsSettled ? 'appMissing' : 'pending');
      if (pin.places.length > 0) return at('ownApp');
      return at(appsSettled && !menuPending ? 'gone' : 'pending');
    }
    const place = pin.places.find((candidate) => !(aiAbsent && isStudioAiEntry(pin, candidate[candidate.length - 1])) && shown(candidate));
    if (!place) {
      const waiting =
        !appsSettled ||
        (app === workbench && menuPending && pin.places.length === 0) ||
        pin.places.some((candidate) => candidate.some((item) => readEntry(item).status === 'pending'));
      return at(waiting ? 'pending' : 'gone');
    }
    const entry = place[place.length - 1];
    const own = app === workbench;
    if (entry.type === 'action') return at(own ? 'listed' : 'ownApp', place);
    const { href, external, unknownName } = resolveHref(entry, `/apps/${appAddressSegment(apps, app)}`, {
      ...templateContext,
      contextSelectorIds: declaredSelectorIds(app),
    });
    if (unknownName !== undefined) return at('unknownName', place);
    if (href === '#' || (!own && navRecordIdReadsData(entry))) return at('ownApp', place);
    return at('listed', place, { href, external });
  });
}

/** A row's button: the app-coloured tile and the entry's name, one line, the rest in its tooltip. */
function MenuFavoriteButton({ face, drag, isMobile }: { face: NavFavoriteFace; drag?: FavoriteRowDragProps; isMobile: boolean }) {
  const content = (
    <>
      <WorkbenchRecentTile app={face.app} icon={face.icon} size={isMobile ? 'md' : 'sm'} />
      <span className="truncate">{face.label}</span>
    </>
  );
  const tooltip = { children: face.tooltip, hidden: isMobile };
  if (!face.href) {
    return (
      <SidebarMenuButton tooltip={tooltip} onClick={face.onRun} data-testid="workbench-favorite-row" {...(drag ?? {})}>
        {content}
      </SidebarMenuButton>
    );
  }
  return (
    <SidebarMenuButton asChild tooltip={tooltip}>
      {face.external ? (
        <a href={face.href} target="_blank" rel="noopener noreferrer" data-testid="workbench-favorite-row" {...(drag ?? {})}>
          {content}
        </a>
      ) : (
        <NavTargetLink to={face.href} data-testid="workbench-favorite-row" {...(drag ?? {})}>
          {content}
        </NavTargetLink>
      )}
    </SidebarMenuButton>
  );
}
