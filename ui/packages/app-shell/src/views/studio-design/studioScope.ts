// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The items that belong to no package, as Studio reads them (objectui#11553).
 *
 * ADR-0126 §7.1 makes a clone of a packaged flow "an ordinary org/install-owned
 * flow", and the clone door strips the package envelope on purpose, so the
 * stored row names no package. Such a row is the environment's own (ADR-0150
 * D1, bucket 4: "environment-authored rows"), and every package-scoped list
 * omits it.
 *
 * These rows are listed on the "All metadata" area's cross-package leg, under
 * its "Loose" source value (`metadataListState.ts`), where a person who may
 * author selects them and moves them into a package (`looseMove.ts`,
 * objectstack#38150). A loose row opens its item page on that leg
 * ({@link packageLessItemPath}), where its draft is published or discarded.
 *
 * The package-less scope that listed the flows among them (`/studio/~org/…`)
 * is retired; `studioOrgScopeRetired.ts` says where its addresses land.
 */

import { STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataItemAddress } from './studioAddress.js';

/**
 * Where an item that belongs to no package opens: its item page on the area's
 * cross-package leg (`/studio/~all/metadata/<type>/<name>`), the page its row
 * of the "Loose" list opens. That leg names no package, so the page is the
 * generic item page whatever the type.
 */
export function packageLessItemPath(item: { type: string; name: string }): string {
  return studioMetadataItemAddress(STUDIO_ALL_PACKAGES_SEGMENT, item.type, item.name);
}

/**
 * The DB-authored pseudo-package. It names no package Studio can open, so an
 * item carrying it is read as package-less, the same reading the app-to-Studio
 * bridge gives it (`studioPackageId` in `utils/appRoute.ts`).
 */
const SYS_METADATA_PSEUDO_PACKAGE = 'sys_metadata';

function namesAPackage(value: unknown): boolean {
  return typeof value === 'string' && value !== '' && value !== SYS_METADATA_PSEUDO_PACKAGE;
}

/**
 * Whether a served metadata item belongs to no package.
 *
 * Reads `_packageId`, the spec's own "owning package machine id"
 * (`MetadataProtectionFields`, which `FlowSchema` spreads). The registry's
 * package filter keeps exactly the items whose `_packageId` equals the asked
 * package, so an item without one is precisely what every package-scoped list
 * omits, and what the "Loose" list holds.
 */
export function isPackageLessItem(item: { _packageId?: unknown } | null | undefined): boolean {
  return !namesAPackage(item?._packageId);
}

/**
 * Whether a pending-draft header belongs to no package. The `_drafts` feed
 * carries the row's binding as `packageId` (`null` for an unbound row).
 */
export function isPackageLessDraft(header: { packageId?: unknown } | null | undefined): boolean {
  return !namesAPackage(header?.packageId);
}
