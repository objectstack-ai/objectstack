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

import { isPackageLessMetadataItem } from '@objectstack/spec/browser-safe';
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
 * Whether a served metadata item belongs to no package.
 *
 * Reads `_packageId`, the spec's own "owning package machine id"
 * (`MetadataProtectionFields`, which `FlowSchema` spreads). The registry's
 * package filter keeps exactly the items whose `_packageId` equals the asked
 * package, so an item without one is precisely what every package-scoped list
 * omits, and what the "Loose" list holds. The database's pseudo-package
 * (`sys_metadata`) names no package Studio can open, so it reads as none, as
 * the app-to-Studio bridge reads it (`studioPackageId` in `utils/appRoute.ts`).
 *
 * The spec's declaration, which the server's loose-item counts read too
 * (objectstack#42690).
 */
export { isPackageLessMetadataItem as isPackageLessItem };

/**
 * Whether a pending-draft header belongs to no package. The `_drafts` feed
 * carries the row's binding as `packageId` (`null` for an unbound row).
 */
export function isPackageLessDraft(header: { packageId?: unknown } | null | undefined): boolean {
  return isPackageLessMetadataItem({ _packageId: header?.packageId });
}
