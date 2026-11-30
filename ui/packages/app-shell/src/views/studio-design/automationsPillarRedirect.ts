// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36903 (Studio redesign epic #36890, step 3 of the address
 * table's switch) — where the retired Automations pillar's address lands.
 *
 * A flow opens its designer full-screen on its metadata address
 * (`/studio/<package>/metadata/flow/<name>`). The pillar's addresses are
 * bookmarks, test pins and links an AI was handed, so each still opens what it
 * named:
 *
 *  - `/automations?surface=flow:<name>` → that flow's designer;
 *  - `/automations` with no flow named, or naming another type → the
 *    package's flow list (the pillar opened its first flow; the list is where
 *    a flow is chosen now, decision 7).
 *
 * The pillar's own qualifiers go (`?surface=`, and `?view=` and `?nav=`, which
 * opened nothing on a flow); everything else is kept verbatim, `?changes=review`
 * (the server's draft review link, `studioChangesReviewLink`) included. The
 * area adds `?package=` itself (`areaLocationRedirect`).
 *
 * The retired package-less scope's `/studio/~org/automations` is not this
 * mapping's: `studioPillarRedirectModel.ts` sends every address of that scope
 * to the Loose list of flows before it reaches here.
 *
 * Pure, so the mapping is pinned without a render.
 */

import { DESIGNER_SURFACE_PARAM, parseSurfaceParam } from '../metadata-admin/nav-selection.js';
import { studioMetadataItemAddress, studioMetadataTypePath } from './studioAddress.js';
import { DESIGNER_SURFACE_NAV_PARAM, DESIGNER_SURFACE_VIEW_PARAM } from './useSurfaceDeepLink.js';

/** The pillar's qualifiers that do not travel to the metadata address. */
const PILLAR_ONLY_PARAMS: readonly string[] = [DESIGNER_SURFACE_PARAM, DESIGNER_SURFACE_VIEW_PARAM, DESIGNER_SURFACE_NAV_PARAM];

function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString();
  if (!query) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${query}`;
}

/**
 * Where `/studio/<package>/automations<search>` lands. `segment` is the route
 * segment as read, a package id; `search` is the URL's query, with or without
 * its `?`.
 */
export function automationsPillarRedirect(segment: string, search: string): string {
  const params = new URLSearchParams(search);
  const target = parseSurfaceParam(params.get(DESIGNER_SURFACE_PARAM));
  const flow = target?.type === 'flow' && target.name ? target.name : null;
  for (const key of PILLAR_ONLY_PARAMS) params.delete(key);
  if (flow) return studioMetadataItemAddress(segment, 'flow', flow, { query: params });
  return withQuery(studioMetadataTypePath(segment, 'flow'), params);
}
