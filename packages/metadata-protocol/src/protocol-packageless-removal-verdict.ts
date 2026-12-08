// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39652] The verdict `deleteMetaItem` applies to the delete naming no
 * package of a stored row whose name a code package ships, ON THE KERNEL IT
 * RUNS ON — asked by the boot census (`sealedOverlayRowOf`) so the remedy it
 * prints names no delete the door refuses, and no refusal the door does not
 * give.
 *
 * The verdict differs by topology, and that is why it lives here:
 *
 *  - an ENVIRONMENT kernel runs the two-tier authorization
 *    ({@link runsPackagedBaseRemovalDoor}), whose packaged-base removal door
 *    (`refusePackagedBaseRemoval`, asked through `packagedBaseRefusal`)
 *    refuses `403 NOT_OVERRIDABLE` every sealed type whose overlay does not
 *    merge at read;
 *  - a HOST-CONFIG kernel (no `environmentId`) skips that door. The removal
 *    is refused there only when it takes the repository path
 *    ({@link deleteTakesRepositoryPath}), whose delete gate
 *    (`SysMetadataRepository.assertDeleteAllowed`) mirrors the same seal; a
 *    type that allows neither an overlay nor runtime creation (`job`,
 *    `queue`, `sharing_rule`, `assignment_rule`, `agent`, `api`) takes the
 *    legacy raw-engine path, which removes the row.
 *
 * `deleteMetaItem` calls the two predicates below where it decides, so the
 * census and the door read one copy of each. Neither reads a stored row: the
 * registry alone.
 */

import type { ProtocolHost } from './protocol-host.js';

/**
 * Whether `deleteMetaItem` runs its two-tier authorization — the packaged-base
 * removal door and the `NOT_CREATABLE` check — on this kernel: an environment
 * kernel. A host-config kernel (no `environmentId`) skips it, and the
 * repository's delete gate is the only seal a removal meets there.
 */
export function runsPackagedBaseRemovalDoor(host: Pick<ProtocolHost, 'environmentId'>): boolean {
    return host.environmentId !== undefined;
}

/**
 * Whether `deleteMetaItem` removes a row of `type` through
 * `SysMetadataRepository` (transaction, history tombstone, watch event, and
 * the repository's delete gate) rather than the legacy raw-engine path: the
 * type allows an overlay or runtime creation. `artifactBacked` is the
 * caller's `isArtifactBacked(type, name)`, read once.
 *
 * [ADR-0131 D6] For an item a managed package ships the hatch decides
 * nothing, the route included: the item takes the route it takes with
 * `OS_METADATA_WRITABLE` shut. Read through the hatch, a code-only managed
 * item's stored residue was routed onto the repository, which refuses it as
 * sealed, away from the raw-engine repair that removes it with the hatch
 * shut — so setting the hatch would have blocked a repair the deployment
 * otherwise has.
 */
export function deleteTakesRepositoryPath(
    host: Pick<ProtocolHost, 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'registryAllowsOverlay'>,
    type: string,
    artifactBacked: boolean,
): boolean {
    const overlayAllowed = artifactBacked ? host.registryAllowsOverlay(type) : host.isOverlayAllowed(type);
    return overlayAllowed || host.isRuntimeCreateAllowed(type);
}

/**
 * Whether `deleteMetaItem` refuses the delete naming no package of a stored
 * row `(type, name)` on the sealed-managed-item ground, on this kernel. `type`
 * is canonical (singular).
 *
 * The door's own verdict (`packagedBaseRefusal`, operation `delete`) is the
 * seal; it is lifted for an origin-gated type, whose stored row the delete
 * removes as repair (`originGatedRemovalRefusal`), and, on a host-config
 * kernel, for a removal that does not take the repository path.
 */
export function refusesPackagelessRemoval(
    host: Pick<ProtocolHost, 'environmentId' | 'isArtifactBacked' | 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'originGatedRemovalRefusal' | 'packagedBaseRefusal' | 'registryAllowsOverlay'>,
    type: string,
    name: string,
): boolean {
    if (host.packagedBaseRefusal({ type, name, operation: 'delete' }) === null) return false;
    if (host.originGatedRemovalRefusal(type, name) !== null) return false;
    if (runsPackagedBaseRemovalDoor(host)) return true;
    return deleteTakesRepositoryPath(host, type, host.isArtifactBacked(type, name));
}
