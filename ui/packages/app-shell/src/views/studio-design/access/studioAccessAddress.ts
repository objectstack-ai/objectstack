// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where the Access group's pages live (objectstack#41283): each is a section
 * of the package, one segment after it, so the builder's `:packageId/:tab`
 * route draws it with no route of its own:
 *
 *  - `/studio/<package>/access-sets` — the package's permission sets;
 *  - `/studio/<package>/access-sets?set=<name>[&tab=<tab>]` — one set;
 *  - `/studio/<package>/access-positions` — the package's positions;
 *  - `/studio/<package>/access-positions?position=<name>[&tab=what]` — one position.
 *
 * On an item's page `tab` also opens an item tool: `references`, `history`,
 * `source`, and the second views `audit` and `layers` (`ItemToolTabs.tsx`'s
 * address values, so a link written for any item page reads the same here),
 * and `review=1` its draft review. On a list, `new=1` opens the create dialog.
 *
 * An "All types" address of a package's permission set or position lands on
 * these pages too ({@link studioAccessAreaAddress}, objectstack#45242): one
 * page edits an item, whichever menu it is opened from.
 *
 * The retired Access pillar's segment (`access`) keeps redirecting
 * (`accessPillarRedirect.ts`); these sections are new names, so no old
 * address changes meaning. Pure: no React, no router.
 */

import { studioPillarPath } from '../studioAddress.js';

/** The permission-set list's section, and the set page's (`?set=`). */
export const STUDIO_ACCESS_SETS_SECTION = 'access-sets';

/** The metadata type the permission-set section lists. */
export const STUDIO_ACCESS_SETS_TYPE = 'permission';

/** The query key naming the open set. */
export const STUDIO_ACCESS_SET_PARAM = 'set';
/** The query key, and its value, that open a list's create dialog. */
export const STUDIO_ACCESS_NEW_PARAM = 'new';
export const STUDIO_ACCESS_NEW_VALUE = '1';
/** The query key naming the set page's tab. */
export const STUDIO_ACCESS_TAB_PARAM = 'tab';

/** The set page's tabs, in the mockup's order. */
export const STUDIO_ACCESS_SET_TABS = ['objects', 'system', 'rules', 'apps', 'admin', 'usage'] as const;
export type StudioAccessSetTab = (typeof STUDIO_ACCESS_SET_TABS)[number];

/** The item tools an Access page opens at `?tab=`, by the address value of each (`itemToolAddress`). */
export type StudioAccessToolAddress = 'references' | 'history' | 'audit' | 'source' | 'layers';

/** The position list's section, and the position page's (`?position=`). */
export const STUDIO_ACCESS_POSITIONS_SECTION = 'access-positions';

/** The metadata type the position section lists. */
export const STUDIO_ACCESS_POSITIONS_TYPE = 'position';

/** The query key naming the open position. */
export const STUDIO_ACCESS_POSITION_PARAM = 'position';

/** The position page's tabs, in the mockup's order. */
export const STUDIO_ACCESS_POSITION_TABS = ['definition', 'what'] as const;
export type StudioAccessPositionTab = (typeof STUDIO_ACCESS_POSITION_TABS)[number];

/** The access overview's section: per object of the package, who can use it and who sees its records. */
export const STUDIO_ACCESS_OVERVIEW_SECTION = 'access-overview';

/** The metadata types whose items the Access group's pages edit. */
export type StudioAccessItemType = typeof STUDIO_ACCESS_SETS_TYPE | typeof STUDIO_ACCESS_POSITIONS_TYPE;

export function isStudioAccessItemType(type: string | null | undefined): type is StudioAccessItemType {
  return type === STUDIO_ACCESS_SETS_TYPE || type === STUDIO_ACCESS_POSITIONS_TYPE;
}

/**
 * Where an "All types" address of a package's permission set or position
 * lands: the item's page, or with no `name` the list with its create dialog
 * open. The query is carried (`tab`, `review`, `changes`) but for `package`,
 * which the path names.
 */
export function studioAccessAreaAddress(
  packageId: string,
  type: StudioAccessItemType,
  name: string | null,
  search: string | URLSearchParams,
): string {
  const sets = type === STUDIO_ACCESS_SETS_TYPE;
  const query = new URLSearchParams(search);
  query.delete('package');
  if (name === null) query.set(STUDIO_ACCESS_NEW_PARAM, STUDIO_ACCESS_NEW_VALUE);
  else query.set(sets ? STUDIO_ACCESS_SET_PARAM : STUDIO_ACCESS_POSITION_PARAM, name);
  return studioPillarPath(packageId, sets ? STUDIO_ACCESS_SETS_SECTION : STUDIO_ACCESS_POSITIONS_SECTION, { query });
}

/** Every section the Access group draws. */
export const STUDIO_ACCESS_SECTIONS: readonly string[] = Object.freeze([
  STUDIO_ACCESS_OVERVIEW_SECTION,
  STUDIO_ACCESS_SETS_SECTION,
  STUDIO_ACCESS_POSITIONS_SECTION,
]);

/** The package's access overview. */
export function studioAccessOverviewPath(packageId: string): string {
  return studioPillarPath(packageId, STUDIO_ACCESS_OVERVIEW_SECTION);
}

/** The package's permission-set list. */
export function studioAccessSetsPath(packageId: string): string {
  return studioPillarPath(packageId, STUDIO_ACCESS_SETS_SECTION);
}

/** One set's page, on `tab` (the landing tab, `objects`, is not written). */
export function studioAccessSetPath(packageId: string, name: string, tab?: StudioAccessSetTab | StudioAccessToolAddress): string {
  const query = new URLSearchParams();
  query.set(STUDIO_ACCESS_SET_PARAM, name);
  if (tab && tab !== 'objects') query.set(STUDIO_ACCESS_TAB_PARAM, tab);
  return studioPillarPath(packageId, STUDIO_ACCESS_SETS_SECTION, { query });
}

/** The tab a set page's query names; an absent or unknown one is the landing tab. */
export function studioAccessSetTabOf(search: string | URLSearchParams): StudioAccessSetTab {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const tab = params.get(STUDIO_ACCESS_TAB_PARAM);
  return (STUDIO_ACCESS_SET_TABS as readonly string[]).includes(tab ?? '') ? (tab as StudioAccessSetTab) : 'objects';
}

/** The package's position list. */
export function studioAccessPositionsPath(packageId: string): string {
  return studioPillarPath(packageId, STUDIO_ACCESS_POSITIONS_SECTION);
}

/** One position's page, on `tab` (the landing tab, `definition`, is not written). */
export function studioAccessPositionPath(packageId: string, name: string, tab?: StudioAccessPositionTab | StudioAccessToolAddress): string {
  const query = new URLSearchParams();
  query.set(STUDIO_ACCESS_POSITION_PARAM, name);
  if (tab && tab !== 'definition') query.set(STUDIO_ACCESS_TAB_PARAM, tab);
  return studioPillarPath(packageId, STUDIO_ACCESS_POSITIONS_SECTION, { query });
}

/** The tab a position page's query names; an absent or unknown one is the landing tab. */
export function studioAccessPositionTabOf(search: string | URLSearchParams): StudioAccessPositionTab {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const tab = params.get(STUDIO_ACCESS_TAB_PARAM);
  return (STUDIO_ACCESS_POSITION_TABS as readonly string[]).includes(tab ?? '') ? (tab as StudioAccessPositionTab) : 'definition';
}
