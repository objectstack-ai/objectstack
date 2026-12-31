// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which app a favorite belongs to (objectstack#39945).
 *
 * One favorite per item: a record, an object or a list view is starred once,
 * under one id that names no app (`record:OBJECT:ID`, `object:NAME`,
 * `view:OBJECT:VIEW`). The app it belongs to is the one its stored `href`
 * names (`/apps/APP/…`), resolved the way the `/apps/:appName/*` route
 * resolves its segment: `matchAppBySegment` over the metadata app list, the
 * package id first, then the name.
 *
 * A star therefore has three states, and every star surface reads them here so
 * none can disagree with another, nor with the sidebar's per-app filter:
 *
 * - `none` — not starred: a press stars it in the current app;
 * - `here` — starred in the current app: a press takes the star off;
 * - `elsewhere` — starred in another app: the star is lit, and a press offers
 *   「已收藏于 X」 with 「在 X 中打开」 (the stored address) and 「取消收藏」. It
 *   never adds a second favorite and never moves the one there is.
 *
 * A favorite owned by no app reads `here` everywhere: a conversation (its
 * address is `/ai…`), an address off the console, an app that no longer
 * resolves, and a nav pin, which belongs to the navigation it pins. Which app's
 * navigation that is, {@link navPinOwner} says (objectstack#47342).
 *
 * @module
 */

import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import type { FavoriteItem } from '../context/FavoritesProvider.js';
import { useFavorites } from '../hooks/useFavorites.js';
import { useServedAppLabel, type ServedAppSource } from '../hooks/useServedAppLabel.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { matchAppBySegment } from '../utils/appRoute.js';

/** The parts of an app the ownership reading needs: its route identity. */
export type FavoriteOwnerApp = { name?: unknown; _packageId?: unknown } & Record<string, unknown>;

/** The app segment a console address names (`/apps/APP/...`), or `undefined`. */
export function favoriteAppSegment(href: string): string | undefined {
  return /^\/apps\/([^/?#]+)/.exec(href)?.[1];
}

/**
 * The app `favorite` belongs to among `apps`, or `undefined` when it belongs
 * to none (a nav pin, a `/ai…` conversation, an address off the console, an
 * app that does not resolve).
 */
export function favoriteOwner<T extends FavoriteOwnerApp>(
  favorite: Pick<FavoriteItem, 'href' | 'type'>,
  apps: readonly T[] | null | undefined,
): T | undefined {
  if (favorite.type === 'nav') return undefined;
  return matchAppBySegment(apps, favoriteAppSegment(favorite.href ?? ''));
}

/** Where a nav pin stands among the apps (see {@link navPinOwner}). */
export interface NavPinOwner<T> {
  /** The app whose menu holds the pinned entry; `undefined` when the pin names none, or one that does not resolve. */
  app: T | undefined;
  /** The app segment the pin names; `undefined` for a pin that names no app. */
  segment: string | undefined;
}

/**
 * The app the nav pin `favorite` belongs to among `apps` (objectstack#47342):
 * the one it records, else, for a pin stored before pins recorded one, the one
 * its address names.
 *
 * That address is where the entry GOES, which need not be the app it sits in: a
 * `url` entry of one app may open a page of another. So an old pin whose
 * addressed app has no entry with its `navId`, while another app does, names no
 * app: like a pin with no address, it is shown only where an entry of its id is.
 */
export function navPinOwner<T extends FavoriteOwnerApp>(
  favorite: Pick<FavoriteItem, 'href' | 'app' | 'navId'>,
  apps: readonly T[] | null | undefined,
): NavPinOwner<T> {
  if (favorite.app) return { app: matchAppBySegment(apps, favorite.app), segment: favorite.app };
  const segment = favoriteAppSegment(favorite.href ?? '');
  if (segment === undefined) return { app: undefined, segment: undefined };
  const app = matchAppBySegment(apps, segment);
  const navId = favorite.navId;
  if (navId && !(app && holdsNavEntry(app, navId)) && (apps ?? []).some((other) => other !== app && holdsNavEntry(other, navId))) {
    return { app: undefined, segment: undefined };
  }
  return { app, segment };
}

/** Whether `app`'s served menu, its areas' included, has an entry with the id `navId` at any depth. */
export function holdsNavEntry(app: FavoriteOwnerApp, navId: string): boolean {
  const holds = (items: unknown): boolean =>
    Array.isArray(items) &&
    items.some((item) => !!item && typeof item === 'object' && (item.id === navId || holds(item.children)));
  return (
    holds(app.navigation) ||
    (Array.isArray(app.areas) && app.areas.some((area) => holds((area as { navigation?: unknown } | null)?.navigation)))
  );
}

/** A star's state (see the module header). */
export type FavoriteStarState<T extends FavoriteOwnerApp = FavoriteOwnerApp> =
  | { state: 'none' }
  | { state: 'here' }
  | { state: 'elsewhere'; owner: T; href: string };

/**
 * The state of the star of `favorite` (the stored entry, or `undefined` when
 * the item is not starred) seen in the app at `currentSegment`. Off an app
 * route, or on a segment no app answers, a stored favorite reads `here`: there
 * is no other app to name.
 */
export function favoriteStarState<T extends FavoriteOwnerApp>(
  favorite: Pick<FavoriteItem, 'href' | 'type'> | undefined,
  apps: readonly T[] | null | undefined,
  currentSegment: string | null | undefined,
): FavoriteStarState<T> {
  if (!favorite) return { state: 'none' };
  const owner = favoriteOwner(favorite, apps);
  if (!owner) return { state: 'here' };
  const current = matchAppBySegment(apps, currentSegment);
  if (!current || current === owner) return { state: 'here' };
  return { state: 'elsewhere', owner, href: favorite.href };
}

/** What a star surface draws for a favorite starred in another app. */
export interface FavoriteElsewhere {
  /** The owning app's display name, the X of 「已收藏于 X」. */
  appLabel: string;
  /** Where 「在 X 中打开」 goes: the favorite's stored address. */
  href: string;
  /** 「取消收藏」: removes the one favorite, in every app. */
  remove: () => void;
}

/**
 * For the app at `currentSegment`: `(id) =>` what to draw when the favorite
 * `id` is starred in another app, or `null` when it is not starred or is
 * starred here.
 */
export function useFavoriteElsewhere(
  currentSegment: string | null | undefined,
): (id: string) => FavoriteElsewhere | null {
  const { favorites, removeFavorite } = useFavorites();
  const { apps } = useMetadata();
  const { appLabel } = useServedAppLabel();
  return useCallback(
    (id: string) => {
      const favorite = favorites.find((f) => f.id === id);
      const star = favoriteStarState(favorite, (apps ?? []) as FavoriteOwnerApp[], currentSegment);
      if (star.state !== 'elsewhere') return null;
      const owner = star.owner;
      const label = typeof owner.name === 'string'
        ? appLabel(owner as unknown as ServedAppSource)
        : String(owner._packageId ?? '');
      return { appLabel: label, href: star.href, remove: () => removeFavorite(id) };
    },
    [favorites, removeFavorite, apps, appLabel, currentSegment],
  );
}

/**
 * The record-header star's reading (`RecordContext.favoriteElsewhere`) of
 * the favorite `id` seen in the app at `currentSegment`: the owning app's
 * name, 「在 X 中打开」 (the stored address, behind the unsaved-edits guard)
 * and 「取消收藏」; `null` when it is not starred or is starred here.
 */
export function useRecordFavoriteElsewhere(
  currentSegment: string | null | undefined,
  id: string | null | undefined,
): { appLabel: string; onOpen: () => void; onRemove: () => void } | null {
  const navigate = useNavigate();
  const { removeFavorite } = useFavorites();
  const elsewhere = useFavoriteElsewhere(currentSegment)(id ?? '');
  const appLabel = id ? elsewhere?.appLabel : undefined;
  const href = id ? elsewhere?.href : undefined;
  return useMemo(
    () =>
      id && appLabel !== undefined && href !== undefined
        ? {
            appLabel,
            onOpen: () => confirmUnsavedLeave(() => navigate(href)),
            onRemove: () => removeFavorite(id),
          }
        : null,
    [id, appLabel, href, navigate, removeFavorite],
  );
}
