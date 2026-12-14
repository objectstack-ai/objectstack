// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37401 — where an address of the Packages page's retired
 * DEVELOPMENT face lands.
 *
 * The Packages page (`developer:packages`) had two faces (objectstack#36834):
 * the administration face Setup → Packages opens (`?face=admin`, and the
 * retired Installed Apps address `?source=marketplace`), and the development
 * face every other address drew. The development face's actions all have a
 * home of their own now, so it draws no page any more:
 *
 *  | action on the retired face            | its home                                                     |
 *  |---------------------------------------|--------------------------------------------------------------|
 *  | Edit package info, Duplicate          | Studio's 「⋯」 package menu (`StudioPackageMenu`)             |
 *  | Export, Revert to last publish        | Studio's 概览 header and its Publish history tab             |
 *  | Publish / discard the pending changes | Studio's top bar Publish and 概览's Pending tab; the revert  |
 *  | Import, New Package                   | Setup → Packages' header                                      |
 *  | View info                             | Setup → Packages' detail sheet                                |
 *  | Enable, Disable, Delete               | Setup → Packages' detail sheet, and Studio's 「⋯」 package menu on the open package (objectstack#41133) |
 *  | the loose items                       | Setup → Packages' loose-items line (adoption retired, objectstack#38150) |
 *
 * Its addresses are bookmarks and the retired `metadata/package` routes (the
 * Studio app's 「Package management」 item that opened it is gone too,
 * objectstack#40310), so each still opens a working page,
 * in ONE redirect, the way the retired Studio pillars do (objectstack#36909):
 *
 *  - for a holder of the Setup → Packages pair: Setup → Packages, with the
 *    Source filter (`?source=`) and the package (`?package=`) the address
 *    named carried over, so a named package opens on its row;
 *  - for anyone else: that package in Studio, on its 概览 Overview, or
 *    Studio's entry (`/studio`) when the address names none, which opens the
 *    package the author was last in.
 *
 * An address that asks for a face (`?face=`, any value or count) is the
 * administration face's, or a refusal the page states; one that keeps
 * `?source=marketplace` and no `face` is the retired Installed Apps address,
 * the administration face too. Neither redirects: `null`.
 *
 * Pure, so the whole table is pinned without a render.
 */

import { STUDIO_ROOT_PATH } from '../studio-design/studioAddress.js';
import { studioPackageOverviewPath } from '../studio-design/studioOverviewAddress.js';
import {
  PACKAGES_ADMIN_FACE,
  PACKAGES_FACE_PARAM,
  PACKAGES_PACKAGE_PARAM,
  PACKAGES_SOURCE_PARAM,
  packagesHref,
} from './packageSource.js';

/**
 * Where an address of the Packages route goes, or `null` when the page draws
 * it (the administration face, or its refusal).
 *
 * @param search the address's query string, `?` included or not (`location.search`).
 * @param holdsSetupPackagesPair whether the principal holds the Setup → Packages
 *   pair (`SETUP_PACKAGES_CAPABILITIES`).
 */
export function retiredPackagesFaceTarget(search: string, holdsSetupPackagesPair: boolean): string | null {
  const params = new URLSearchParams(search);
  if (params.has(PACKAGES_FACE_PARAM)) return null;
  const sources = params.getAll(PACKAGES_SOURCE_PARAM);
  if (sources.length === 1 && sources[0] === 'marketplace') return null;

  const packageId = params.get(PACKAGES_PACKAGE_PARAM);
  if (!holdsSetupPackagesPair) {
    return packageId ? studioPackageOverviewPath(packageId) : STUDIO_ROOT_PATH;
  }
  const next = new URLSearchParams([[PACKAGES_FACE_PARAM, PACKAGES_ADMIN_FACE]]);
  // Every Source the address named, as named: an unknown or repeated one is
  // refused by name on the administration face, as it was here.
  for (const source of sources) next.append(PACKAGES_SOURCE_PARAM, source);
  if (packageId) next.set(PACKAGES_PACKAGE_PARAM, packageId);
  return `${packagesHref('/apps/setup')}?${next.toString()}`;
}
