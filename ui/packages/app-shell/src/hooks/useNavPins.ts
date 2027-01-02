/**
 * useNavPins
 *
 * Thin shim over `useFavorites` that exposes the legacy pin API used by
 * `NavigationRenderer`. Pin state for sidebar navigation items is stored as
 * `type: 'nav'` favorites with `pinned: true` and `navId` pointing back at
 * the originating `NavigationItem.id`. Backed by the same backend channel as
 * regular favorites (UserDataAdapter), so pins now sync across devices.
 *
 * The pins keep the user's order (objectui#12059): `pinnedIds` lists them in
 * it, a new pin joins it at the end, an unpin leaves it, and `reorderPins`
 * rearranges it. The order is the nav favorites' order in that same store, so
 * it syncs with the pins and never lives in localStorage alone.
 *
 * A pin belongs to one app (objectstack#47342): handed the app whose menu it
 * serves, the hook reads and writes that app's pins alone, so an entry another
 * app keeps under the same id is not pinned by it. A pin stored before pins
 * recorded their app is read as it is (`navPinOwner`) and never rewritten.
 *
 * Migration from the old `objectui-nav-pins` localStorage key happens once
 * on `<FavoritesProvider>` mount — see `migrateLegacyNavPins`.
 *
 * @module
 */

import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { NavigationItem } from '@object-ui/types';
import { resolveHref, resolveNavItemLabel } from '@object-ui/layout';
import { useFavorites } from '../context/FavoritesProvider.js';
import type { FavoriteItem } from '../context/FavoritesProvider.js';
import { navPinOwner, type FavoriteOwnerApp } from '../layout/favoriteOwner.js';
import { appAddressSegment } from '../utils/appRoute.js';
import { declaredSelectorIds } from '../views/navUnknownName.js';

const MAX_PINS = 20;

/**
 * Synthesize the `href` for a NavigationItem in isolation from a sidebar.
 *
 * Delegates to `@object-ui/layout`'s `resolveHref` so all routing
 * semantics (recordId templates, componentRef, viewName, …) stay
 * consistent with what the sidebar renders.
 *
 * Returns an empty string for non-routable item types or unresolved
 * `#` placeholders; consumers should treat empty href as "fall back
 * to live nav tree". Template variables on `recordId` are NOT resolved
 * here (no auth context at pin-storage time) — the pinned href will
 * gracefully degrade to the list view in that case, matching what
 * `resolveHref` does when its templateContext is missing. An entry whose
 * `recordId` reads its own `dataSource` (`{data}`, objectstack#41604) has no
 * list to degrade to: `resolveHref` answers `#`, so its stored href is empty.
 * So is that of an entry naming a value that does not exist (objectstack#47788).
 */
function deriveHref(item: NavigationItem, basePath: string, app: unknown): string {
  const { href, external } = resolveHref(item, basePath, { contextSelectorIds: declaredSelectorIds(app) });
  if (external) return href;
  if (!href || href === '#') return '';
  return href;
}

/** The id of a nav pin: its app's address segment, then the entry's id. */
function favoriteIdFor(navId: string, segment: string | undefined): string {
  return segment === undefined ? `nav:${navId}` : `nav:${segment}:${navId}`;
}

/** The app whose menu the pins are of. */
export interface NavPinScope {
  /** The app, as `apps` holds it. */
  app: FavoriteOwnerApp | null | undefined;
  /** The metadata app list, the one `/apps/SEGMENT` resolves on. */
  apps: readonly FavoriteOwnerApp[];
}

/** The pinned favorites of the app of `scope`, and those naming no app; every pin without an app. */
function pinsInScope(favorites: readonly FavoriteItem[], scope: NavPinScope | undefined): FavoriteItem[] {
  return favorites.filter((f) => {
    if (f.type !== 'nav' || !f.navId) return false;
    if (!scope?.app) return true;
    const owner = navPinOwner(f, scope.apps);
    return owner.segment === undefined || owner.app === scope.app;
  });
}

/**
 * The pins of the app `scope` names. Without a scope (or without its app) every
 * pin counts, matched by the entry's id alone, and a new pin records no app.
 */
export function useNavPins(scope?: NavPinScope) {
  const {
    favorites,
    addFavorite,
    removeFavorite,
    setPinned,
    pinnedNavIds: allPinnedNavIds,
    reorderNavPins,
  } = useFavorites();
  const app = scope?.app;
  const apps = scope?.apps;

  const pinnedNavIds = useMemo(() => {
    if (!app || !apps) return allPinnedNavIds;
    return new Set(pinsInScope(favorites, { app, apps }).filter((f) => f.pinned).map((f) => f.navId!));
  }, [app, apps, favorites, allPinnedNavIds]);

  // The callbacks below read the latest store and app when they are called: a
  // menu row is memoised on them, so they keep one identity as pins change.
  const latest = useRef({ favorites, scope });
  useLayoutEffect(() => {
    latest.current = { favorites, scope };
  });

  const togglePin = useCallback(
    (itemId: string, pinned: boolean, item?: NavigationItem, basePath?: string) => {
      const { favorites: stored, scope: at } = latest.current;
      const held = pinsInScope(stored, at).filter((f) => f.navId === itemId);
      if (!pinned) {
        // Unpinning a nav favorite removes it entirely — nav-pins exist
        // solely to surface the item in the sidebar Pinned section. Each is
        // removed by the id it was stored under.
        for (const favorite of held) removeFavorite(favorite.id);
        return;
      }
      // Pinned before, in either id form: only the flag can be off.
      if (held.length > 0) {
        setPinned(held[0].id, true);
        return;
      }
      // A NavigationItem gives the favorite its label and href, so backend sync
      // carries portable data. A separator is never pinnable and carries no
      // `label` (objectui#10867).
      if (!item || item.type === 'separator') return;
      const segment = at?.app ? appAddressSegment(at.apps, at.app) : undefined;
      addFavorite({
        id: favoriteIdFor(itemId, segment),
        // An entry's `label` may be absent (objectui#9868: it inherits its
        // target's label at render time). A `type: 'nav'` favorite's label
        // is a placeholder — every list renders the live nav tree's label —
        // so the machine-name text the renderer falls back to is enough here.
        label: resolveNavItemLabel(item),
        href: deriveHref(item, basePath ?? '', at?.app),
        type: 'nav',
        navId: itemId,
        ...(segment === undefined ? {} : { app: segment }),
        pinned: true,
      });
    },
    [addFavorite, removeFavorite, setPinned],
  );

  const isPinned = useCallback(
    (itemId: string) => pinnedNavIds.has(itemId),
    [pinnedNavIds],
  );

  /**
   * Apply pinned state to a navigation item tree. Returns new items with
   * `pinned` property set based on stored pin state. Caps the displayed pin
   * count at `MAX_PINS` — additional `pinnedNavIds` (e.g. coming from another
   * device with a larger cap) are silently ignored at render time.
   */
  const applyPins = useCallback(
    (items: NavigationItem[]): NavigationItem[] => {
      if (pinnedNavIds.size === 0) {
        // Fast path: drop any stale `pinned: true` left by previous renders.
        let anyStale = false;
        for (const it of items) if (it.pinned) { anyStale = true; break; }
        if (!anyStale) return items;
      }
      let pinCount = 0;
      const walk = (list: NavigationItem[]): NavigationItem[] =>
        list.map(item => {
          // A separator carries no `pinned` and no children (objectui#10867).
          if (item.type === 'separator') return item;
          const shouldPin = pinnedNavIds.has(item.id) && pinCount < MAX_PINS;
          if (shouldPin) pinCount++;
          const children = item.children?.length ? walk(item.children) : item.children;
          if (shouldPin !== (item.pinned ?? false) || children !== item.children) {
            return { ...item, pinned: shouldPin, children };
          }
          return item;
        });
      return walk(items);
    },
    [pinnedNavIds],
  );

  const clearPins = useCallback(() => {
    // Remove every nav-pin favorite — content favorites are untouched.
    for (const f of favorites) {
      if (f.type === 'nav') removeFavorite(f.id);
    }
  }, [favorites, removeFavorite]);

  /** The pinned nav ids, in the user's pinned order. */
  const pinnedIds = useMemo(() => Array.from(pinnedNavIds), [pinnedNavIds]);

  /**
   * Store a new pinned order: `orderedIds` are nav ids as the user arranged
   * them. Pins it does not name (another app's, say) keep their places.
   */
  const reorderPins = useCallback(
    (orderedIds: string[]) => {
      const { favorites: stored, scope: at } = latest.current;
      const own = pinsInScope(stored, at);
      reorderNavPins(orderedIds.map((navId) => own.find((f) => f.navId === navId)?.id ?? navId));
    },
    [reorderNavPins],
  );

  return { pinnedIds, togglePin, isPinned, applyPins, clearPins, reorderPins };
}

// Re-export the type for legacy import paths.
export type { FavoriteItem } from '../context/FavoritesProvider.js';
