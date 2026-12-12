// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D2/D9, ADR-0131 D6, #34226, #34402] A package's write of its OWN
 * item of a sealed package-scoped type, beside an item of the same name that a
 * package of another namespace ships.
 *
 * A behavioural or presentation item is `(package, name)` (ADR-0150 D1, the
 * types {@link PACKAGE_SCOPED_TYPES} lists), and co-owners of one namespace
 * keep a name unique (D2). So two packages of two namespaces each hold their
 * own item of a name, and install lets both ship it. The managed seal
 * (ADR-0131 D6) is about the SHIPPED item: a write that would replace a
 * package's shipped item in place is refused. A write a package addresses to
 * its own item of the name replaces nothing a package ships, so no door that
 * judges a write as an override of the shipped item may judge it so:
 *
 * - the save door's seal (`refusePackagedBaseOverride`);
 * - the write intent the save door, the draft promotion, its undo and every
 *   restore hand the repository (`override-artifact` is the repository's own
 *   managed seal);
 * - the delete door's receipt, which reads whether a shipped item sits under
 *   the address it removes.
 *
 * Each of them asks {@link isOwnPackageItemWrite} in place of the name-wide
 * artifact check, so the verdict is one per write. It was the permission
 * set's alone (#34226); every sealed package-scoped type asks it now.
 *
 * Every write that does override a shipped item stays sealed exactly as
 * before: one naming no package, one addressed to the shipper, one addressed
 * to the shipper's customization pair (ADR-0146: the pair customizes the
 * base's own items, whatever namespace the pair declares), and one addressed
 * to a package that MEETS the shipper under the type's own holders-meet
 * predicate ({@link packageHoldersMeet}): a co-owner of its namespace, a
 * package with no namespace, a name the platform requests by its bare
 * spelling. Every package that ships the name is judged, never the first
 * found, so the answer is the same in every registration order.
 */

import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import { namespacedHoldersMeet } from '@objectstack/spec/kernel';
import {
    PACKAGE_SCOPED_TYPES,
    bareNameHoldersMeet,
    isBareNameOneHolderType,
    isPairOf,
    isPlatformRequestedBareName,
    type PackageScopedType,
} from '@objectstack/metadata-core';
import { permissionSetHoldersMeet } from '@objectstack/core';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { lookupArtifactItem, shippedArtifactsOf, shippingPackagesOf, type ArtifactLookupHost } from './protocol-artifact-lookup.js';
import { ProtocolWriteGatesTables } from './protocol-write-gates-tables.js';

/**
 * The types a package's own write is judged for: every package-scoped type
 * ({@link PACKAGE_SCOPED_TYPES}) the registry does not open to an environment
 * overlay (`allowEnvironmentOverlay`, the overlay types `dashboard`, `report`
 * and `email_template`, which the seal never judges). Derived, so a type that
 * joins the package-scoped list, or a sealed type the static registry does not
 * list (`webhook`, `connector`, `analytics_cube`: the seal reads them as
 * sealed), is judged without a code edit.
 */
export const OWN_PACKAGE_ITEM_WRITE_TYPES: readonly PackageScopedType[] = Object.freeze(
    PACKAGE_SCOPED_TYPES.filter((type) => !ProtocolWriteGatesTables.OVERLAY_ALLOWED_TYPES.has(type)),
);

/** Is `type` (singular or plural) one {@link OWN_PACKAGE_ITEM_WRITE_TYPES} lists? */
function ownPackageItemWriteType(type: string): PackageScopedType | undefined {
    const singular = PLURAL_TO_SINGULAR[type] ?? type;
    return (OWN_PACKAGE_ITEM_WRITE_TYPES as readonly string[]).includes(singular) ? singular as PackageScopedType : undefined;
}

/**
 * Is a write of `(type, name)` addressed to `packageId` that package's OWN
 * item, beside items other namespaces' packages ship: a write that overrides
 * no shipped item ({@link overridesShippedItem}), though the name is
 * artifact-backed? `false` for a type not in
 * {@link OWN_PACKAGE_ITEM_WRITE_TYPES}, and for a write naming no package.
 */
export function isOwnPackageItemWrite(engine: unknown, type: string, name: string, packageId: string | null | undefined): boolean {
    const singular = ownPackageItemWriteType(type);
    if (singular === undefined) return false;
    if (typeof packageId !== 'string' || packageId === '') return false;
    return !overridesShippedItem(engine, singular, packageId, name);
}

/**
 * Do a writing package and a package that ships `(type, name)` MEET, so that
 * the writer's item of the name IS the shipper's item, by the type's own
 * holders-meet predicate, the one its install gate asks:
 *
 * - `permission`: `permissionSetHoldersMeet` (`@objectstack/core`);
 * - a bare-name type (`BARE_NAME_ONE_HOLDER_TYPES`): `bareNameHoldersMeet`
 *   (`@objectstack/metadata-core`, the copy objectql's install gate re-exports);
 * - every other package-scoped type: ADR-0150 D2, co-owners of a namespace
 *   keep a name unique, so two holders meet unless both declare a namespace
 *   and the two differ (`namespacedHoldersMeet`, `@objectstack/spec`), and a
 *   name the platform requests by its bare spelling keeps one holder.
 */
export function packageHoldersMeet(
    type: PackageScopedType,
    writerNamespace: string | undefined,
    shipperNamespace: string | undefined,
    name: string,
): boolean {
    if (type === 'permission') return permissionSetHoldersMeet(writerNamespace, shipperNamespace, name);
    if (isBareNameOneHolderType(type)) return bareNameHoldersMeet(type, writerNamespace, shipperNamespace, name);
    if (isPlatformRequestedBareName(type, name)) return true;
    return namespacedHoldersMeet(writerNamespace, shipperNamespace);
}

/**
 * Does a write of `(type, name)` addressed to the package `writer` override
 * an item a package ships? It does when `writer` is a shipper's customization
 * pair, or meets a shipper under {@link packageHoldersMeet} (a package meets
 * itself, so the shipper's own write is judged by that clause). An `action`
 * is judged against every package that ships an action of the name, on any
 * object: the seal reads the name, and an override of any of them is sealed.
 *
 * `true` when no shipping package can be read: the seal then judges the name
 * as it always did.
 */
function overridesShippedItem(engine: unknown, type: PackageScopedType, writer: string, name: string): boolean {
    const lookup: Pick<ArtifactLookupHost, 'engine' | 'lookupArtifactItem' | 'shippingPackagesOf'> = {
        engine: engine as ArtifactLookupHost['engine'],
        lookupArtifactItem: (...a) => lookupArtifactItem.call(lookup, ...a),
        shippingPackagesOf: (...a) => shippingPackagesOf.call(lookup, ...a),
    };
    const shippers = new Set<string>();
    for (const artifact of shippedArtifactsOf.call(lookup, type, name)) {
        const packageId = (artifact as { _packageId?: unknown } | null)?._packageId;
        if (typeof packageId === 'string' && packageId !== '') shippers.add(packageId);
    }
    if (shippers.size === 0) return true;
    const registry = (engine as { registry?: { getPackage?: (id: string) => { manifest?: { namespace?: unknown } } | undefined } } | null)?.registry;
    const namespaceOf = (packageId: string): string | undefined => {
        const namespace = registry?.getPackage?.(packageId)?.manifest?.namespace;
        return typeof namespace === 'string' && namespace !== '' ? namespace : undefined;
    };
    const installed = installedManifestsOfEngine(engine);
    return [...shippers].some((shipper) => isPairOf(writer, shipper, installed)
        || packageHoldersMeet(type, namespaceOf(writer), namespaceOf(shipper), name));
}
