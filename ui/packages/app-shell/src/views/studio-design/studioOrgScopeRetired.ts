// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 (ADR-0084's amendment of 2026-11-26) — Studio's
 * package-less scope (`/studio/~org/…`, objectui#11553) is retired. The items
 * that belong to no package are listed on the area's cross-package leg under
 * its "Loose" source value, where they are selected and moved into a package
 * (`looseMove.ts`), so the scope that listed the package-less flows alone has
 * no page left.
 *
 * Every address of the scope still opens: it lands on the Loose list of flows,
 * `/studio/~all/metadata/flow?source=loose`. That is one target for the
 * scope's list, a flow's own address and its `/history`, the old
 * `/studio/~org/automations` deep links, and a `?package=~org` link from
 * another leg. A flow's address lands on the list, not on the flow: the list
 * is where the flow is found and moved, and its row opens the flow's page.
 *
 * This module is the one mapping. Its callers are the three places a Studio
 * address is read before a page mounts: the design surface
 * (`StudioDesignSurface`), the retired pillar addresses' redirect
 * (`studioPillarRedirectModel.ts`) and the area's own leg redirect
 * (`areaLocationRedirect`). A host that declares the `/studio` routes may
 * call it from a route of the segment too, so the address is answered before
 * the builder loads (the console's `StudioRoute` does).
 *
 * ## The segment stays reserved
 *
 * `~` is outside every package-id alphabet in play: the spec's
 * `MANIFEST_ID_PATTERN` (lowercase letters, digits, hyphens, dots), which this
 * app judges ids by (`isSpecPackageId`), and the alphabet `sanitizePackageId`
 * keeps (`packages-io.ts`, which also keeps underscores). So no package id can
 * ever equal the segment, and redirecting it shadows no package.
 */

import { LIST_LOOSE_SOURCE, LIST_QUERY_PARAM, LIST_SORT_PARAM, LIST_SOURCE_PARAM } from '../metadata-admin/metadataListState.js';
import { RETIRED_ORG_SCOPE_SEGMENT, STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataAreaAddress } from './studioAddress.js';

// The retired segment is Studio address vocabulary, owned by `studioAddress.ts`; re-exported here.
export { RETIRED_ORG_SCOPE_SEGMENT } from './studioAddress.js';

/** The one type the retired scope served: the Loose list its addresses land on is this type's. */
const RETIRED_ORG_SCOPE_TYPE = 'flow';

/**
 * What an old address's query keeps: the list's search and its sort, which
 * mean the same on the Loose list. Everything else goes: the scope's own
 * `?source=` value (`runtime`), `?package=`, `?scope=`, a retired pillar's
 * `?flow=` and `?surface=`, and `?changes=review`, whose sheet retired with
 * the scope.
 */
export const RETIRED_ORG_SCOPE_KEPT_PARAMS: readonly string[] = Object.freeze([LIST_QUERY_PARAM, LIST_SORT_PARAM]);

/** Whether a `/studio/:packageId` route segment, or a `?package=` value, names the retired package-less scope. */
export function isRetiredOrgScope(segment: string | null | undefined): boolean {
  return segment === RETIRED_ORG_SCOPE_SEGMENT;
}

/**
 * Where an address of the retired scope lands: the Loose list of flows on the
 * cross-package leg, with the search and the sort the address carried.
 *
 * `search` is the old address's query, with or without its `?`.
 */
export function retiredOrgScopeTarget(search = ''): string {
  const from = new URLSearchParams(search);
  const query = new URLSearchParams({ [LIST_SOURCE_PARAM]: LIST_LOOSE_SOURCE });
  for (const key of RETIRED_ORG_SCOPE_KEPT_PARAMS) {
    const value = from.get(key);
    if (value) query.set(key, value);
  }
  return studioMetadataAreaAddress(STUDIO_ALL_PACKAGES_SEGMENT, RETIRED_ORG_SCOPE_TYPE, { query });
}
