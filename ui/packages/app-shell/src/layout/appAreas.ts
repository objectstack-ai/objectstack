// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app's areas as one member sees them (objectstack#46242): the one function
 * the sidebar asks for the open app and the app menus ask for every other app,
 * so no surface offers an area another one hides.
 *
 * What an app DECLARES is its `areas` as served; what is visible is derived
 * here. A surface that edits the menu reads the former.
 *
 * @module
 */

import {
  drawnNavigationEntries,
  hasVisibleNavigationItems,
  resolveActiveNavItem,
  resolveHref,
  type NavTemplateContext,
  type NavigationVisibilityOptions,
} from '@object-ui/layout';
import type { NavigationArea, NavigationItem } from '@object-ui/types';
import { withoutUnreadableObjectEntries, type ObjectReadCheck } from '../utils/navObjectReadGate.js';
import { isSameApp, navigationOnAppAddress } from '../utils/appRoute.js';
import { withoutAccountMenuGroup } from './accountMenuNav.js';
import { areaForRoute } from './sidebarAreaElection.js';
import { resolveDeclaredLandingRoute, type LandingVisibilityEvaluator } from '../console/appDeclaredLanding.js';

/** The member's gates an area is judged by: the entry guards and the object-read verdict. */
export interface AppAreaGates extends NavigationVisibilityOptions {
  can: ObjectReadCheck;
}

/** One app's visible areas, with what it takes to open a page of one. */
export interface AppAreasView {
  /** The app as the metadata list holds it. */
  app: { name?: string; _packageId?: string };
  /** The app's key (`appIdentityKey`), what is remembered of it is kept under. */
  appKey: string;
  /** The app's address, `/apps/SEGMENT`. */
  basePath: string;
  /** The visible areas, in declaration order, each with its readable entries. */
  areas: NavigationArea[];
  gates: AppAreaGates;
  templateContext?: NavTemplateContext;
}

/** The app that is open: its areas, the one shown now, and how to show another in place. */
export interface OpenAppAreas extends AppAreasView {
  activeAreaId: string | null;
  /** Shows the area's menu without leaving the page. */
  showArea: (areaId: string) => void;
}

/** Whether an app with these visible areas counts as one that has areas: one alone is an ordinary app. */
export function hasAreas(visible: readonly unknown[]): boolean {
  return visible.length > 1;
}

/** The id of the area {@link servedAreas} adds. No declared area has it: a declared id is snake_case. */
export const OTHER_AREA_ID = 'platform:other';

/**
 * An app's areas as the menus offer them (objectstack#46266): the declared
 * ones, and at the end one more, *Other*, for what the app's top-level
 * `navigation` holds. Entries other packages contribute fold in there and
 * never into an area, and an app with areas draws no `navigation` of its own,
 * so without it they are in no menu. An app that declares no areas has none.
 */
export function servedAreas(
  app: { areas?: NavigationArea[]; navigation?: NavigationArea['navigation'] } | null | undefined,
): NavigationArea[] {
  const declared = Array.isArray(app?.areas) ? app.areas : [];
  const rest = withoutAccountMenuGroup(Array.isArray(app?.navigation) ? app.navigation : []);
  if (declared.length === 0 || rest.length === 0) return declared;
  return [...declared, { id: OTHER_AREA_ID, label: 'Other', icon: 'blocks', navigation: rest }];
}

/** The id an app without areas keeps its one menu under. No declared area has it, as with {@link OTHER_AREA_ID}. */
export const APP_MENU_ID = 'platform:menu';

/**
 * Every menu of an app, as areas (objectstack#46560): its areas, or for an app
 * that declares none the one menu it has, so that what is remembered of a page
 * is one rule for both. Which apps HAVE areas is {@link servedAreas}' answer.
 */
export function appMenus(
  areas: NavigationArea[],
  navigation: NavigationArea['navigation'] | null | undefined,
): NavigationArea[] {
  if (areas.length > 0 || !navigation || navigation.length === 0) return areas;
  return [{ id: APP_MENU_ID, label: '', navigation }];
}

/** Whether the app, as served, could have areas for anyone: the cheap question before the member's own. */
export function declaresAreas(app: object | null | undefined): boolean {
  return hasAreas(servedAreas(app as Parameters<typeof servedAreas>[0]));
}

/** The app's areas ({@link servedAreas}), with every entry that names the app written on its one address (`navigationOnAppAddress`). */
export function areasOnAppAddress(
  apps: Parameters<typeof navigationOnAppAddress>[0],
  app: (AppAreasView['app'] & Parameters<typeof servedAreas>[0]) | null | undefined,
): NavigationArea[] {
  return servedAreas(app).map((area) => {
    if (!area.navigation) return area;
    const navigation = navigationOnAppAddress(apps, app, area.navigation);
    return navigation === area.navigation ? area : { ...area, navigation };
  });
}

/** {@link appMenus} of an app as served, on the app's one address. */
export function menuAreasOnAppAddress(
  apps: Parameters<typeof navigationOnAppAddress>[0],
  app: (AppAreasView['app'] & Parameters<typeof servedAreas>[0]) | null | undefined,
): NavigationArea[] {
  const navigation = withoutAccountMenuGroup(Array.isArray(app?.navigation) ? app.navigation : []);
  return appMenus(areasOnAppAddress(apps, app), navigationOnAppAddress(apps, app, navigation));
}

/**
 * The areas of an app this member sees: entries bound to an object they may
 * not read are pruned, and an area is visible when an entry of it is drawn. A
 * tree with nothing to prune comes back as the array it was.
 */
export function visibleAppAreas(
  areas: readonly NavigationArea[] | null | undefined,
  gates: AppAreaGates,
): NavigationArea[] {
  return (areas ?? [])
    .map((area) => {
      if (!area.navigation) return area;
      const navigation = withoutUnreadableObjectEntries(area.navigation, gates.can);
      return navigation === area.navigation ? area : { ...area, navigation };
    })
    .filter((area) => hasVisibleNavigationItems(area.navigation ?? [], gates));
}

/**
 * The same areas holding only the entries drawn for this member, flat. The
 * area of a page is judged by these: an entry hidden from them, with the
 * address of one they see in another area, claims no page.
 */
export function areasAsDrawn(visible: readonly NavigationArea[], gates: AppAreaGates): NavigationArea[] {
  return visible.map((area) => ({ ...area, navigation: drawnNavigationEntries(area.navigation ?? [], gates) }));
}

/**
 * Whether one of the offered apps shows this member areas. The open app's are
 * worked out already. Another app's are judged by the open app's gates, which
 * read nothing for it: an entry that takes a read of its own to be judged does
 * not count here, and does in the menu.
 */
export function offersAreas(
  apps: readonly AppAreasView['app'][],
  open: Pick<AppAreasView, 'app' | 'areas'> | null,
  gates: AppAreaGates,
): boolean {
  if (open && hasAreas(open.areas) && apps.some((app) => isSameApp(app, open.app))) return true;
  return apps.some(
    (app) =>
      !(open && isSameApp(app, open.app)) &&
      declaresAreas(app) &&
      hasAreas(visibleAppAreas(servedAreas(app as Parameters<typeof servedAreas>[0]), gates)),
  );
}

/** The address of the first entry of the area that opens a page inside the console, or `null`. */
export function firstAreaPage(view: AppAreasView, areaId: string): string | null {
  const area = view.areas.find((candidate) => candidate.id === areaId);
  for (const entry of drawnNavigationEntries(area?.navigation ?? [], view.gates)) {
    if (entry.type === 'action') continue;
    const { href, external, server } = resolveHref(entry, view.basePath, view.templateContext);
    if (!external && !server && href.startsWith('/')) return href;
  }
  return null;
}

/** The entry of the area this member sees that addresses `path` (a pathname with its search), or `null`. */
export function areaPageEntry(view: AppAreasView, areaId: string, path: string): NavigationItem | null {
  const area = view.areas.find((candidate) => candidate.id === areaId);
  if (!area) return null;
  const at = path.indexOf('?');
  try {
    // Asked first: an entry may match on the object alone and leave the rest to the page.
    decodeURIComponent(path);
    return resolveActiveNavItem(
      drawnNavigationEntries(area.navigation ?? [], view.gates),
      at < 0 ? path : path.slice(0, at),
      at < 0 ? '' : path.slice(at),
      view.basePath,
      view.templateContext,
    );
  } catch {
    // A stored address with a broken escape (`%zz`) is no page.
    return null;
  }
}

/** Whether an entry of the area this member sees addresses `path`. */
export function areaHoldsPage(view: AppAreasView, areaId: string, path: string): boolean {
  return areaPageEntry(view, areaId, path) !== null;
}

/** The area whose entry addresses `path` best, over the areas this member sees, or `null`. */
export function pageAreaId(view: AppAreasView, path: string): string | null {
  const [pathname = '', search] = path.split(/(?=\?)/, 2);
  const { basePath, templateContext } = view;
  try {
    decodeURIComponent(path);
    return areaForRoute(areasAsDrawn(view.areas, view.gates), { pathname, search: search ?? '', basePath, templateContext });
  } catch {
    return null;
  }
}

/** The area holding the entry the app's declared `landing` names for this member, or `null`. */
export function landingAreaId(
  landing: unknown,
  drawn: readonly NavigationArea[],
  evaluateVisibility: LandingVisibilityEvaluator,
): string | null {
  if (!Array.isArray(landing)) return null;
  for (const entry of landing) {
    const area = drawn.find((candidate) =>
      resolveDeclaredLandingRoute([entry], [candidate.navigation], evaluateVisibility, () => candidate.id),
    );
    if (area) return area.id;
  }
  return null;
}
