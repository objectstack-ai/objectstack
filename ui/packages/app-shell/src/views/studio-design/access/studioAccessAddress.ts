// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where the Access group's pages live (objectstack#41283): each is a section
 * of the package, one segment after it, so the builder's `:packageId/:tab`
 * route draws it with no route of its own:
 *
 *  - `/studio/<package>/access-sets` — the package's permission sets;
 *  - `/studio/<package>/access-sets?set=<name>[&tab=<tab>]` — one set.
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
/** The query key naming the set page's tab. */
export const STUDIO_ACCESS_TAB_PARAM = 'tab';

/** The set page's tabs, in the mockup's order. */
export const STUDIO_ACCESS_SET_TABS = ['objects', 'system', 'rules', 'apps', 'admin', 'usage'] as const;
export type StudioAccessSetTab = (typeof STUDIO_ACCESS_SET_TABS)[number];

/** Every section the Access group draws. */
export const STUDIO_ACCESS_SECTIONS: readonly string[] = Object.freeze([STUDIO_ACCESS_SETS_SECTION]);

/** The package's permission-set list. */
export function studioAccessSetsPath(packageId: string): string {
  return studioPillarPath(packageId, STUDIO_ACCESS_SETS_SECTION);
}

/** One set's page, on `tab` (the landing tab, `objects`, is not written). */
export function studioAccessSetPath(packageId: string, name: string, tab?: StudioAccessSetTab): string {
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
