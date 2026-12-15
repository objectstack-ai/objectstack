// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3/D5, red line 2] Which code layer the save's credential
 * carry-forward may start from at a package address X
 * (`readCodeLayerForCarryForward` in `protocol-discovery-and-bases.ts`): X's
 * own item, an item of X's customization pair or of the base X is the pair of,
 * an item bound to no package (the environment's), or none.
 */

import { isPairOf } from '@objectstack/metadata-core';
import { storedItemPackageId } from '@objectstack/metadata/stored-item-package';
import { installedManifestsOfEngine } from './installed-manifests.js';
import type { ProtocolHost } from './protocol-host.js';

/**
 * Is `data`, an item the carry-forward read at the package address
 * `request.packageId`, another package's: one stamped with a package that is
 * neither that package nor a customization pair of it or of which it is the
 * pair? Stricter than the read's `serviceCopyOfAnotherPackage`: a stamp the
 * registry does not list counts too. `false` for no address, no item, and an
 * item bound to no package (the `sys_metadata` sentinel included).
 */
export function codeLayerOfAnotherPackage(
    host: Pick<ProtocolHost, 'engine'>,
    request: { packageId?: string },
    data: unknown,
): boolean {
    const packageId = request.packageId;
    if (!packageId || data === undefined || data === null) return false;
    const stamped = storedItemPackageId(data);
    if (stamped === undefined || stamped === packageId) return false;
    const installed = installedManifestsOfEngine(host.engine);
    return !isPairOf(stamped, packageId, installed) && !isPairOf(packageId, stamped, installed);
}
