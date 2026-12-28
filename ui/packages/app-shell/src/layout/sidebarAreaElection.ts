/**
 * Which navigation area the Console sidebar shows for the current route.
 *
 * "The entry the current route addresses" is the entry
 * `resolveActiveNavItem` elects, the same match `NavigationRenderer` uses to
 * highlight a row, so on a page that an entry addresses the elected area and
 * the highlighted entry always agree. A page of an object that no entry
 * addresses is the one exception: it highlights no row, and takes an area with
 * an entry of that object, by a match of its own ({@link areaListsRouteObject}).
 *
 * @module
 */

import { resolveActiveNavItem } from '@object-ui/layout';
import type { NavigationArea, NavigationItem } from '@object-ui/types';

type NavTemplateContext = Parameters<typeof resolveActiveNavItem>[4];

/** The route an area is judged against. */
export interface SidebarAreaRoute {
  pathname: string;
  search: string;
  basePath: string;
  templateContext?: NavTemplateContext;
}

/** Whether an entry of `area` addresses the route. */
export function areaAddressesRoute(area: NavigationArea, route: SidebarAreaRoute): boolean {
  return (
    resolveActiveNavItem(
      area.navigation ?? [],
      route.pathname,
      route.search,
      route.basePath,
      route.templateContext,
    ) !== null
  );
}

/**
 * The id of the area whose navigation holds the entry the route addresses, or
 * `null` when no area's entry does. The match runs once over every area's
 * entries together, so the most specific entry wins across areas, and a tie
 * goes to the earlier area, as it does to the earlier row within one menu.
 */
export function areaForRoute(areas: NavigationArea[], route: SidebarAreaRoute): string | null {
  const active = resolveActiveNavItem(
    areas.flatMap((area) => area.navigation ?? []),
    route.pathname,
    route.search,
    route.basePath,
    route.templateContext,
  );
  if (!active) return null;
  const holds = (items: NavigationItem[] | undefined): boolean =>
    !!items?.some((item) => item === active || holds(item.children));
  return areas.find((area) => holds(area.navigation))?.id ?? null;
}

/**
 * Whether an entry of `area` is of the object whose page the route is: its
 * list, one of its views, or a record of it, whatever the entry itself opens
 * (objectstack#46253). It marks no row, so it is asked only for a page that no
 * entry addresses.
 */
function areaListsRouteObject(area: NavigationArea, route: SidebarAreaRoute): boolean {
  const lists = (items: NavigationItem[] | undefined): boolean =>
    !!items?.some((item) =>
      item.type === 'object' && item.objectName
        ? `${route.pathname}/`.startsWith(`${route.basePath}/${item.objectName}/`)
        : lists(item.children),
    );
  return lists(area.navigation);
}

/** The history-state key of a page opened by pressing an area: the area it was opened for. */
export const SIDEBAR_AREA_STATE = 'sidebarArea';

/** The area this history entry was opened for, if it was opened by pressing one. */
export function pickedArea(state: unknown): string | null {
  const picked = (state as Record<string, unknown> | null | undefined)?.[SIDEBAR_AREA_STATE];
  return typeof picked === 'string' ? picked : null;
}

/** What decides beyond the route: see {@link electSidebarArea}. */
export interface SidebarAreaHints {
  /** The area the reader pressed to open this page ({@link pickedArea}). */
  picked?: string | null;
  /** For the app's own root, which is no entry's page: the areas to try, best first. */
  home?: readonly (string | null | undefined)[];
}

/**
 * The area the sidebar shows, given the one it shows now.
 *
 * The area the reader pressed to open the page is shown while one of its
 * entries addresses the route, also after a reload. The current area stays
 * while one of its entries does, so a reader's own area pick is not overridden
 * on a page that area holds. Otherwise the area holding the entry the route
 * addresses is elected. With none, a page of an object (a view without an entry
 * of its own, a record) takes an area with an entry of that object, the current
 * one before the others. With none, the app's root takes the first visible of
 * `hints.home`; it outranks the current area, which there is only what stood
 * before the hints could be read (an address about to be redirected, access
 * not known yet). Everything else keeps the current area, else takes the first
 * visible one.
 */
export function electSidebarArea(
  visibleAreas: NavigationArea[],
  currentId: string | null,
  route: SidebarAreaRoute | null,
  hints: SidebarAreaHints = {},
): string | null {
  if (visibleAreas.length === 0) return null;
  const visible = (id: string | null | undefined) => visibleAreas.find((area) => area.id === id);
  const current = visible(currentId);
  if (route) {
    const picked = visible(hints.picked);
    if (picked && areaAddressesRoute(picked, route)) return picked.id;
    if (current && areaAddressesRoute(current, route)) return current.id;
    const routed = areaForRoute(visibleAreas, route);
    if (routed) return routed;
    const ofObject = [current, ...visibleAreas].find((area) => area && areaListsRouteObject(area, route));
    if (ofObject) return ofObject.id;
  }
  if (route && isAppRoot(route)) {
    const home = hints.home?.find((id) => visible(id));
    if (home) return home;
  }
  return (current ?? visibleAreas[0]).id;
}

/** `/apps/<segment>` and nothing below it. An app answers to several segments, so the depth is what counts. */
function isAppRoot(route: SidebarAreaRoute): boolean {
  const depth = (path: string) => path.split('/').filter(Boolean).length;
  return depth(route.pathname) === depth(route.basePath);
}
