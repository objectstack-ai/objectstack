// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29985 codemod] The "Registry hydration, view expansion, write-through,
 * object storage" facet of `ObjectStackProtocolImplementation`: the bodies of
 * `applyObjectRegistryMutation`, `overlayPackageMismatchError`,
 * `hydrateOverlayIntoRegistry`, `expandRuntimeViewContainer`,
 * `shippedViewContainerOf`, `runtimeViewContainerPackage`,
 * `isShippedByAnotherPackage`, `hydrateExpandedViewItems`,
 * `reconcileViewExpansions`, `anotherPackageShips`,
 * `applyRegistryWriteThrough`, `restoreArtifactRegistryView`,
 * `ensureObjectStorage`, `dropObjectStorage`, `unboundOwnerPackageRefusal`,
 * `dropStorageRemainingRowsRefusal` moved out of `protocol.ts` whole (split
 * by #29998).
 *
 * A MOVE, not a redesign. `ProtocolRegistryHydrationFacet` is a stateless facet over the host
 * (ruling 6624345766): each static method below is the body of the class
 * member of the same name as `packages/metadata-protocol/scripts/host-split.mjs`
 * moves one (ruling E, item E1), with `this.<member>` read as `host.<member>`
 * and nothing else changed. The facet holds no state: the fields stay on the
 * class, and a body reaches them through the host (`protocol-host.ts`).
 *
 * The class keeps every member as a one-line delegation. A public member
 * keeps its docblock there, which the published `.d.ts` prints; a private
 * member's docblock moved here with its body (docblock ownership).
 *
 * What a body reads from elsewhere, it imports from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import { overlayMemberWhere } from './migrations/overlay-index.js';
import { storedRowDocument } from './item-lock.js';
import { installedManifestsOf, isPairOf, isTenantAuthored, itemDiscriminator } from '@objectstack/metadata-core';
import type { InstalledPackageSource } from '@objectstack/metadata-core';
import { isPackageScopedType } from '@objectstack/core';
import { PACKAGE_SLOTTED_STORE_TYPES } from '@objectstack/metadata';
import { pluralToSingular } from '@objectstack/spec/shared';
import { expandViewContainer, isAggregatedViewContainer } from '@objectstack/spec/ui';
import { bindStoredRow } from './stored-row-binding.js';
import { incomingTakesStoredFlowSlot } from './stored-flow-slot.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import { OBJECT_EXTENSION_TYPE } from './protocol-object-extension-item.js';
import { accessKeyServingSuffix } from './protocol-stored-access-key.js';
import { PICKLIST_EXTENSION_TYPE, registerStoredPicklistExtension, resyncStoredPicklistExtensions } from './protocol-picklist-extension-item.js';
import type { PicklistExtensionRegistry } from './protocol-picklist-extension-item.js';
import { POSITION_EXTENSION_TYPE, registerStoredPositionExtension, resyncStoredPositionExtensions, type PositionExtensionRegistry } from './protocol-position-extension-item.js';
import { PERMISSION_EXTENSION_TYPE, registerStoredPermissionExtension, resyncStoredPermissionExtensions, type PermissionExtensionRegistry } from './protocol-permission-extension-item.js';
import { canonicalMetaType } from './protocol-meta-type-schema.js';
import { remainingRowsPhrase } from './protocol-authoring-refusals.js';
import { holderPhrase, type HiddenHolderOf } from './protocol-hidden-rows.js';
import {
    boundPackageOf,
    bundleMemberOf,
    BORROWED_ENVELOPE_DECLINED_TYPES,
    declinesBorrowedEnvelope,
    isShippedViewItem,
    mergeArtifactProtection,
    stateTenantAuthorship,
    withRowBinding,
} from './protocol-package-bindings.js';
import type { HydrationOptions, ShippingPackages, UnboundOwnerRefusalState } from './protocol-package-bindings.js';
import { bundleMemberDiscriminator } from './protocol-bundle-members.js';
import { recordAwaitingOverride } from './protocol-awaited-override-base.js';
import { packageScopedRefusalOf } from './protocol-meta-item-reads.js';
import { isPairRowRemoval } from './protocol-packaged-base-refusal.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { HEAL_BINDING_UNKNOWN, type HealPackageBinding } from './protocol-heal-binding.js';
import type { ViewContainerWrite } from './protocol-package-bindings.js';
import type { ProtocolHost } from './protocol-host.js';
import { objectStorageLeftNotice, type DroppedObjectStorage } from './protocol-storage-left-notice.js';
import type { RuntimeAuthoringIssue } from './runtime-authoring-gate.js';
import { clientFacingFailureText } from './protocol-client-failures.js';
import { declinesLeftoverDocRow, type LeftoverDocRegistry, recordPackagelessDocRow, SEALED_SIBLING_TYPES } from './protocol-leftover-doc-heal.js';
import { isNameHolderType, takesOwnPackageSlot } from './protocol-own-package-item.js';
import { recordBareSlotRow } from './protocol-slot-beside-disabled-rows.js';
import { followLentEnvelope, forgetLentEnvelope, LENT_ENVELOPE_TYPES, recordDeclinedViewRow, recordLentEnvelope } from './protocol-lent-envelope-heal.js';
// [#29985 codemod] `ObjectStackProtocolImplementation` here is `ObjectStackProtocolImplementationStatics` (imported AS the class): forwarders to its statics (#30147).
import { ObjectStackProtocolImplementationStatics as ObjectStackProtocolImplementation } from './protocol.js';

/**
 * [#32366, ADR-0150 D5] The one line {@link ProtocolRegistryHydrationFacet.restoreArtifactRegistryView}
 * logs when its walk stops on a throw: which item, why, what the registry may
 * keep serving, and the fix. At `error`: the stored rows and the registry then
 * disagree while nothing looks broken (AGENTS.md, degradation log levels). A
 * package-scoped refusal (a read naming no package, of a name two packages
 * hold) is named as one, with the package the refused read named as the store
 * read it (its `callerPackageId`: a package-less read is "no package") and the
 * holders its message lists. `entry` says what became of the registry entry:
 * left as it was, retired from the bare slot (a refused package-less or
 * non-holder heal, seat ruling 6812637203 Q2 and epic ruling 6818436831),
 * retired from the removed row's own package slot only (#32620: the bare slot
 * held none the heal may remove), or none retired because the verb removed
 * nothing (an empty slot, or a packaged artifact it refuses).
 */
function registryHealStoppedMessage(type: string, name: string, error: unknown, entry: 'kept' | 'retired' | 'slot-retired' | 'none-retired' = 'kept'): string {
    const reason = error instanceof Error ? error.message : String(error);
    const refusal = packageScopedRefusalOf(error);
    const named = boundPackageOf(refusal?.callerPackageId);
    const why = refusal !== undefined
        ? `the metadata service refused the baseline read, which named ${named === undefined ? 'no package' : `package '${named}'`}: ${reason}`
        : reason;
    if (entry === 'slot-retired') {
        return `[Protocol] the registry heal after the removal of ${type} '${name}' stopped: ${why}. `
            + 'The removed row\'s registry entry was retired from its own package\'s slot, the bare slot held none the heal may '
            + 'remove, and no baseline was registered, so a read naming no package answers the store\'s refusal naming every holder.';
    }
    if (entry === 'none-retired') {
        return `[Protocol] the registry heal after the removal of ${type} '${name}' stopped: ${why}. `
            + 'No registry entry was retired, because the bare slot held none the heal may remove (it was empty, or it holds a '
            + 'packaged artifact, which is never retired), and no baseline was registered; the stored rows are already correct, and '
            + 'if a registry reader still serves the removed row, the next reload (or restart) re-hydrates the registry from them.';
    }
    if (entry === 'retired') {
        return `[Protocol] the registry heal after the removal of ${type} '${name}' stopped: ${why}. `
            + 'The removed row\'s registry entry was retired from the bare slot and no baseline was registered, so a read naming no '
            + 'package answers the store\'s refusal naming every holder; if a registry reader still serves the removed row, the next '
            + 'reload (or restart) re-hydrates the registry from the stored rows and heals it.';
    }
    return `[Protocol] the registry heal after the removal of ${type} '${name}' stopped: ${why}. `
        + 'The stored rows are already correct, but the registry entry is left as it was and may serve the removed row '
        + 'while every read looks normal; the next reload (or restart) re-hydrates the registry from the stored rows and heals it.';
}

/** A MetadataService read's answer, as {@link ProtocolHost.readItemFromMetadataService} gives it. */
type ServiceRead = { data: unknown; degraded: boolean; errors: string[] };

/**
 * [#32366 S1, ADR-0146, ADR-0150 D3] The baseline the delete heal's tier 2
 * reads for a removed row bound to `packageId` (`undefined`: package-less).
 *
 * The row's own package first: a holder's row restores that holder's
 * baseline, never another package's. A settled miss there means the package
 * holds no item of the name in the service, so the row was a customization of
 * the name, not an item of its own. The case that matters is an App's pair
 * row, the declared override of a holder's item (ADR-0146; `action` is an
 * open type): what serves the name once the row is gone is what a read naming
 * no package answers (D3, never a guess), as on `main` before this read named
 * a package:
 *
 * - the one holder's item, for a name one package holds;
 * - for a name two or more packages hold, that read is refused. The BASE the
 *   pair row overrides is then named by the pair relation, never picked: each
 *   package candidate the refusal lists is asked whether the removal is a pair
 *   row of theirs ({@link isPairRowRemoval}, the delete door's own predicate).
 *   Exactly one base ⇒ its baseline. Otherwise the refusal stands, and the
 *   walk stops with it, logged, retiring the removed row's bare-slot entry
 *   (epic ruling 6818436831, #32620);
 * - no holder at all (a clean miss) ⇒ the settled miss stands, and the walk
 *   goes on to tier 3: the row was the item;
 * - a degraded read ⇒ degraded: the walk stops without retiring.
 *
 * Asked of the service rather than the registry: tier 1 has already healed
 * whenever the registry holds the base's composite artifact under a shadow.
 * [#42793] It is also reached where the artifact stands with NO shadow over it
 * (a row the hydrator declined): the walk then reads the baseline for its
 * verdict alone and registers none of it ({@link packagedArtifactStands}).
 *
 * [#33832, ADR-0150 D3, epic ruling 6818436831] ⛔ Except where the service
 * cannot name a holder. A type addressed by `(package, name)` that the service
 * stores by name alone (outside `PACKAGE_SLOTTED_STORE_TYPES`: `dashboard`,
 * `report`, `page`, `app`, …) keeps ONE item per name, the one registered
 * last, and answers it to a read naming any package or none. Where the
 * registry holds the name for two or more packages, that answer is a pick, and
 * registered in the bare slot it served the last-registered holder's item to
 * every bare registry lookup and listed it twice. So no baseline is read: a
 * settled miss, and tier 3 retires only the removed row's own entry. The bare
 * slot stays empty, and a read naming no package answers the registry's
 * refusal naming every holder, as the hydrator leaves it.
 */
async function readHealBaseline(
    host: Pick<ProtocolHost, 'engine' | 'readItemFromMetadataService'>,
    type: string,
    name: string,
    packageId: string | undefined,
): Promise<ServiceRead> {
    const canonical = canonicalMetaType(type);
    if (isPackageScopedType(canonical) && !PACKAGE_SLOTTED_STORE_TYPES.has(canonical)) {
        const registry = (host.engine as { registry?: { packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): readonly string[] | undefined } } | undefined)?.registry;
        const holders = registry?.packageScopedHoldersOf?.(canonical, name, undefined, { includeDisabledPackages: true }) ?? [];
        if (holders.length > 1) return { data: undefined, degraded: false, errors: [] };
    }
    const own = await host.readItemFromMetadataService(type, name, packageId);
    if (packageId === undefined || (own.data !== undefined && own.data !== null) || own.degraded) return own;
    try {
        const bare = await host.readItemFromMetadataService(type, name);
        return bare.data !== undefined && bare.data !== null
            ? bare
            : { data: undefined, degraded: bare.degraded, errors: [...own.errors, ...bare.errors] };
    } catch (error) {
        const refusal = packageScopedRefusalOf(error);
        if (refusal === undefined) throw error;
        const installed = installedManifestsOfEngine(host.engine);
        const bases = refusal.candidates.flatMap((candidate) => (
            candidate.kind === 'package' && isPairRowRemoval(type, candidate.packageId, packageId, installed)
                ? [candidate.packageId]
                : []
        ));
        if (bases.length !== 1) throw error;
        return host.readItemFromMetadataService(type, name, bases[0]);
    }
}

/**
 * [#42793] Whether a packaged artifact of the item stands in the registry under
 * its package's own key (`<packageId>:<name>`), so the delete heal's tier 2 has
 * nothing to restore: that entry already serves the name, as it did before the
 * removed row was saved. Asked where tier 1 has declined, so no plain-key entry
 * shadows it.
 *
 * A baseline registered in the bare slot beside it is a second copy of the
 * package's item. Every registry reader answers the bare slot first, while an
 * artifact reload re-registers the package's key alone, so the list, the email
 * render door and the mail sent kept the body of the reset until a restart.
 *
 * Two questions, because the artifact lookup alone cannot tell the two slots
 * apart: with no packaged key it falls back to a bare entry that carries a
 * package's stamp (a baseline an earlier heal registered, or a row wearing that
 * baseline's envelope), and that entry is exactly what tier 2 must replace. So
 * the registry is asked which package a row naming NO package is bound to over
 * this artifact, which counts packaged keys only (`overlayRowBinding`): `null`
 * is none. A disabled package's artifact counts: a disable is reversible and
 * its items stay registered. The artifact is read for the removed row's own
 * bundle `member`: a member no package ships has none.
 *
 * ⛔ Not an `object`: its packaged definition is a contributor, not an item
 * slot, and every reader resolves it there, so the plain-key copy serves none
 * and tier 2 keeps it as before (#23645).
 */
function packagedArtifactStands(
    host: Pick<ProtocolHost, 'engine' | 'lookupArtifactItem'>,
    type: string,
    name: string,
    member: string | undefined,
): boolean {
    if (type === 'object') return false;
    const registry = (host.engine as { registry?: { overlayRowBinding?(type: string, name: string, item: unknown, options?: { includeDisabledPackages?: boolean }): string | null | undefined } } | undefined)?.registry;
    if (typeof registry?.overlayRowBinding !== 'function') return false;
    const artifact = host.lookupArtifactItem(type, name, undefined, member);
    if (artifact === undefined || artifact === null) return false;
    return registry.overlayRowBinding(type, name, withRowBinding(artifact, null), { includeDisabledPackages: true }) !== null;
}

/**
 * [#32568] The one package holding `(type, name)` in the registry, `undefined`
 * when none does (the lookup naming no package then finds no artifact either),
 * and `null` when two or more do: a package-less row of the name wears no
 * holder's envelope.
 */
function soleHolderOf(registry: { packageScopedHoldersOf?(type: string, name: string): readonly string[] | undefined }, type: string, name: string): string | null | undefined {
    const holders = typeof registry.packageScopedHoldersOf === 'function' ? registry.packageScopedHoldersOf(type, name) ?? [] : [];
    if (holders.length > 1) return null;
    return holders[0];
}

/**
 * [#32692, ADR-0150 D4] Whether the read-side hydrator judges the holder a
 * stored row of the package-scoped `canonicalType` binds to
 * ({@link namesNoHolderAmongMany}, {@link pairRowEnvelopeHolder}). Not:
 *
 *  - a `flow`: its row registers as the tenant row it is, with no envelope
 *    (#20913);
 *  - a row-served type ({@link BORROWED_ENVELOPE_DECLINED_TYPES}): its reads
 *    answer such a row from the row, and {@link declinesBorrowedEnvelope}
 *    keeps it out of the bare slot;
 *  - a `permission`: a stored fork of a shipped permission set keeps the
 *    disposition of its own maintainer ruling (detection, never a silent
 *    change of the grants the deployment enforces; see
 *    `isUnservedSealedOverlay`). A row of a package that holds no set of the
 *    name is that package's own set (ADR-0150 D2): it wears no other
 *    package's envelope ({@link ownPermissionEnvelope}) and takes its own
 *    package's slot ({@link takesPackageOverlaySlot}), so it is never a
 *    holder's item to decline.
 */
function judgesRowHolder(canonicalType: string): boolean {
    return canonicalType !== 'flow' && canonicalType !== 'permission' && !BORROWED_ENVELOPE_DECLINED_TYPES.has(canonicalType);
}

/**
 * [#32692, ADR-0150 D4] Whether a stored row of the package-scoped `type`,
 * bound to `packageId`, names a package that holds no item of `name` while
 * two or more OTHER packages do. Such a row is no holder's item: the artifact
 * lookup scoped to its package falls back to the package registered first,
 * so registered it wore that package's envelope and took that package's slot,
 * a different slot in each registration order. It is declined, never grafted
 * onto a holder picked for it (red line 2). Every type it reaches is sealed
 * once a package ships the name (ADR-0131 D6), so the boot census
 * `metadata_sealed_overlay_unserved` reports the row.
 *
 * Every holder counts, a disabled one included, since a binding must not move
 * with a reversible disable (ADR-0150 D3). A customization pair of a holder
 * (ADR-0146) is not such a package: its row is judged by
 * {@link pairRowEnvelopeHolder}. With one holder the row keeps its reading as
 * before: one holder is the only package it can mean.
 */
function namesNoHolderAmongMany(
    registry: InstalledPackageSource & { packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): readonly string[] | undefined },
    type: string,
    packageId: string | null | undefined,
    name: string,
): boolean {
    const bound = boundPackageOf(packageId);
    if (bound === undefined || typeof registry.packageScopedHoldersOf !== 'function') return false;
    // The row's own package asks as the caller, so its own holding stays in
    // the set even when it is a bundle addition (a dependent's locale its base
    // does not ship): that package holds the name, and the row is its own.
    if ((registry.packageScopedHoldersOf(type, name, bound, { includeDisabledPackages: true }) ?? []).includes(bound)) return false;
    const holders = holdersOfEvery(registry, type, name);
    if (holders.length < 2) return false;
    const installed = installedManifestsOf(registry);
    return !holders.some((holder) => isPairOf(bound, holder, installed));
}

/**
 * [#33127, ADR-0150 D4 "registry overlay slot (ADR-0005)"] Whether a stored row
 * of `canonicalType` bound to a package registers into that package's overlay
 * slot (`SchemaRegistry#registerItem`'s `storedRowPackage`) instead of the
 * name's one bare slot: the types the metadata service stores per `(package,
 * name)` ({@link PACKAGE_SLOTTED_STORE_TYPES}), so the registry keeps one entry
 * per stored row as the store keeps one row per package. With one bare slot,
 * two packages' rows of a name (or a package's row beside its pair's, or a
 * pair's row beside the package-less row of one member) kept only the row
 * registered last: the other package's exact read and its registry item
 * answered its shipped item, or nothing, by save or hydration order.
 *
 * ⛔ Not a `flow`: the name's one bare slot keeps the shipping package's
 * declared override over any other row ({@link incomingTakesStoredFlowSlot},
 * #28717), which the boot pull reads. A package-less row keeps the bare slot.
 *
 * A `permission` takes its package's slot too (ADR-0150 D2/D3 "security
 * catalog: permission sets by (package, name)"): a set is `(package, name)`, so
 * two namespaces' stored sets of one name are two sets, each served at its own
 * package and each retired by its own delete, in every boot read order. With
 * the one bare slot the set stored last took the other package's place, so the
 * save door had to refuse a second namespace's stored set. Its envelope is its
 * own package's ({@link ownPermissionEnvelope}).
 */
function takesPackageOverlaySlot(canonicalType: string): boolean {
    return PACKAGE_SLOTTED_STORE_TYPES.has(canonicalType) && canonicalType !== 'flow';
}

/**
 * [ADR-0150 D2/D4] The artifact whose envelope a stored `permission` row bound
 * to `bound` wears: `artifact` only when it is the row's own package's set, or
 * the set of the base whose customization pair `bound` is (ADR-0146). The
 * artifact lookup scoped to a package that ships no set of the name falls back
 * to a package that does; that package's envelope is never this row's. With
 * none of its own, the row registers as the tenant-authored set it is, bound
 * to its own package. Any other type, or a package-less row, keeps `artifact`.
 */
function ownPermissionEnvelope(
    registry: InstalledPackageSource,
    canonicalType: string,
    bound: string | undefined,
    artifact: unknown,
): unknown {
    if (canonicalType !== 'permission' || bound === undefined || artifact === undefined || artifact === null) return artifact;
    const shipper = (artifact as { _packageId?: unknown })._packageId;
    if (shipper === bound) return artifact;
    return typeof shipper === 'string' && isPairOf(bound, shipper, installedManifestsOf(registry)) ? artifact : undefined;
}

/** {@link pairRowEnvelopeHolder}'s answer for a row that is not a customization pair's row of a two-holder name. */
const NOT_A_PAIR_ROW = Symbol('not-a-pair-row');

/**
 * [#32692, ADR-0150 D4, ADR-0146] The holder whose envelope a stored row of
 * the package-scoped `type`, bound to `packageId`, wears when `packageId` is a
 * customization pair of a holder of `name`, holds no item of the name itself,
 * and two or more packages hold the name: the holder the registry binds the
 * row to (`overlayRowBinding`, the one owner rule the exact read and every
 * overlay-slot reader follow), counted over every holder, a disabled one
 * included, so the envelope never moves with a reversible disable (ADR-0150
 * D3). `null` when that rule binds it to none (a shared pair customizing
 * several holders with no declared `overrides.package`, or one declaring a
 * package it does not customize): the row is declined, never grafted onto a
 * holder picked for it. The artifact lookup scoped to the pair id falls back
 * to the package registered FIRST, so without this a pair row of the second
 * holder wore the first holder's envelope and was served as the first
 * holder's item, in one registration order and not the other.
 * {@link NOT_A_PAIR_ROW} for any other row, and for every row of a name one
 * package holds, which keep their lookup.
 */
function pairRowEnvelopeHolder(
    registry: InstalledPackageSource & {
        packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): readonly string[] | undefined;
        overlayRowBinding?(type: string, name: string, item: unknown, options?: { includeDisabledPackages?: boolean }): string | null | undefined;
    },
    type: string,
    packageId: string | null | undefined,
    name: string,
    data: unknown,
): string | null | typeof NOT_A_PAIR_ROW {
    const bound = boundPackageOf(packageId);
    if (bound === undefined || typeof registry.packageScopedHoldersOf !== 'function') return NOT_A_PAIR_ROW;
    if ((registry.packageScopedHoldersOf(type, name, bound, { includeDisabledPackages: true }) ?? []).includes(bound)) return NOT_A_PAIR_ROW;
    const holders = holdersOfEvery(registry, type, name);
    if (holders.length < 2) return NOT_A_PAIR_ROW;
    const installed = installedManifestsOf(registry);
    const pairedHolders = holders.filter((holder) => isPairOf(bound, holder, installed));
    if (pairedHolders.length === 0) return NOT_A_PAIR_ROW;
    if (typeof registry.overlayRowBinding !== 'function') return pairedHolders.length === 1 ? pairedHolders[0] : null;
    const binding = registry.overlayRowBinding(type, name, { ...(data as Record<string, unknown>), _packageId: bound }, { includeDisabledPackages: true });
    return typeof binding === 'string' && binding !== bound && holders.includes(binding) ? binding : null;
}

/** Every package holding `(type, name)`, a disabled one included (ADR-0150 D3: a binding never moves with a disable). */
function holdersOfEvery(
    registry: { packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): readonly string[] | undefined },
    type: string,
    name: string,
): readonly string[] {
    return registry.packageScopedHoldersOf?.(type, name, null, { includeDisabledPackages: true }) ?? [];
}

/**
 * [#32820] A package-less row of a name ONE package held when the read-side
 * hydrator laid it in, under that holder's artifact envelope
 * ({@link soleHolderOf}): what the registry entry was built from, so it can be
 * built again when the holder set changes.
 */
interface SoleHolderEnvelope {
    readonly host: Pick<ProtocolHost, 'lookupArtifactItem'>;
    readonly type: string;
    readonly canonicalType: string;
    readonly name: string;
    readonly member: string | undefined;
    readonly data: unknown;
    /** The holder whose envelope the entry wears; `undefined` while no holder is served and it wears none (#33127 heal 2). */
    readonly holder: string | undefined;
    /** The entry as registered: the heal touches the slot only while it still holds this object. */
    readonly registered: unknown;
}

/** The engine's registry, as the hydrator reads it (its registration is the hydrator's own call, untyped there too). */
type EnvelopeRegistry = {
    readonly [member: string]: any;
    getItem?(type: string, name: string, currentPackageId?: string, member?: string): unknown;
    packageScopedHoldersOf?(type: string, name: string): readonly string[] | undefined;
    onPackageEnabled?(listener: (packageId: string) => void): () => void;
    onPackageInstalled?(listener: (packageId: string) => void): () => void;
    recordRestoreOnRefusal?(key: string, capture: () => () => void): void;
};

/**
 * [#32820] The overlay types whose package-less row the heal rebuilds: the
 * three the narrowings declare (their changesets and ADR-0087 entries
 * `package-less-overlay-row-holder-slot-on-reenable` and, [#38754], for the
 * heal at an install, `package-less-overlay-row-holder-slot-on-install`). A package-less
 * `permission` row also wears its sole holder's envelope, but two holders of a
 * permission set are refused by the registry today; when that rule opens, the
 * heal widens to it only in a change that declares it (contract review s1).
 */
const HEALED_OVERLAY_TYPES: ReadonlySet<string> = new Set(['email_template', 'dashboard', 'report']);

/** Per registry, the {@link SoleHolderEnvelope} of each bare-slot key (`type`, `name`, member). */
const soleHolderEnvelopes = new WeakMap<object, Map<string, SoleHolderEnvelope>>();

const envelopeKey = (type: string, name: string, member: string | undefined) => `${type}\u0000${name}\u0000${member ?? ''}`;

/**
 * [#32820, ADR-0150 D4] Record (or, with no `holder`, forget) the envelope a
 * package-less row's registry entry wears. The first record for a registry
 * subscribes {@link healSoleHolderEnvelopes} to its package enables and
 * [#38754, #33127 heal 1] its package installs: a second holder of the name
 * arrives either way.
 */
function recordSoleHolderEnvelope(registry: EnvelopeRegistry, key: string, envelope: SoleHolderEnvelope | undefined): void {
    let records = soleHolderEnvelopes.get(registry);
    if (envelope === undefined) {
        records?.delete(key);
        return;
    }
    if (records === undefined) {
        if (typeof registry.onPackageEnabled !== 'function') return;
        const created = new Map<string, SoleHolderEnvelope>();
        records = created;
        soleHolderEnvelopes.set(registry, created);
        const heal = () => healSoleHolderEnvelopes(registry, created);
        registry.onPackageEnabled(heal);
        registry.onPackageInstalled?.(heal);
    }
    records.set(key, envelope);
}

/**
 * [#32820, ADR-0150 D4] A package-less overlay row the read-side hydrator laid
 * into a holder's slot while that holder alone was served (another holder of
 * the name disabled) wears that holder's envelope, so the registry reads it
 * as that holder's own item (`getPackageScopedItem`, the scoped list, the
 * execution list). An enable that serves a second holder makes it a
 * customization no holder can claim: the entry is built again as the
 * hydrator builds it for the holders served now (none's envelope with two),
 * so each holder's slot answers its own item again, as with no hydration in
 * the disabled period. Synchronous, inside the enable, so every enable door
 * (`PATCH /packages/:id/enable`, an install's `enableOnInstall`) answers
 * after it. [#38754, #33127 heal 1] The same at an install that adds a second
 * holder after the hydration (`SchemaRegistry#onPackageInstalled`, announced
 * by `ObjectQL.registerApp` once the body's run has ended), so every install
 * door answers after it too; an install of a package that holds no recorded
 * name finds the same holder and leaves the entry as it is.
 *
 * Only an entry the slot still holds as registered: a later write, delete or
 * hydration replaced it and owns the slot.
 */
function healSoleHolderEnvelopes(registry: EnvelopeRegistry, records: Map<string, SoleHolderEnvelope>): void {
    for (const [key, record] of [...records]) {
        if (typeof registry.getItem !== 'function'
            || registry.getItem(record.type, record.name, undefined, record.member) !== record.registered) {
            records.delete(key);
            continue;
        }
        const holder = soleHolderOf(registry, record.canonicalType, record.name);
        if (holder === record.holder) continue;
        // [#33127 heal 2] No holder served (every holder disabled): the row
        // wears none, as the hydrator lays it, and the record is kept, so the
        // enable that serves one holder builds it under that holder's envelope.
        // The lookup naming no package answered a disabled holder's artifact,
        // and the record was dropped with nothing left to build again.
        const artifact = typeof holder === 'string' ? record.host.lookupArtifactItem(record.type, record.name, holder, record.member) : undefined;
        const registered = mergeArtifactProtection(record.type, stateTenantAuthorship(withRowBinding(record.data, undefined)), artifact);
        // [#38754] Inside a registration run another caller opened (an
        // artifact's packages, a reload), a later member's refusal takes the
        // install back and puts the slot back with the registry's own
        // entries: the record is put back with it, so the retried install's
        // announcement still finds the entry to build again.
        const sitting = record.registered;
        registry.recordRestoreOnRefusal?.(`soleHolderEnvelope\u0000${key}`, () => () => {
            if (registry.getItem?.(record.type, record.name, undefined, record.member) !== sitting) registry.registerItem(record.type, sitting, 'name');
            if (registry.getItem?.(record.type, record.name, undefined, record.member) === sitting) {
                records.set(key, record);
                followLentEnvelope(registry, record.type, record.name, record.member, sitting);
            }
        });
        registry.registerItem(record.type, registered, 'name');
        // [#37500] …and the uninstall heal's record of the slot follows it.
        followLentEnvelope(registry, record.type, record.name, record.member, registered);
        if (typeof holder === 'string' && artifact) records.set(key, { ...record, holder, registered });
        else if (holder === undefined) records.set(key, { ...record, holder: undefined, registered });
        else records.delete(key);
    }
}

/**
 * [#34402 R2, #41151] Is a stored row, bound to `packageId`, one the reads
 * decline ({@link ProtocolHost.declinesStoredRow}) of a package that neither
 * ships `(type, name)` nor is a shipper's customization pair: a co-owner of a
 * shipper's namespace, a dependent of a shipper, a package that declares no
 * namespace or that the registry does not list, or one whose declared
 * override the reads do not serve? Registered by name, such a row stood in
 * the shipper's registry slot, so the shipper's address and the runtime
 * served its body while every read declined it. It is not registered, as a
 * declined package-less row is not (#32568). A shipper's own row (#4624,
 * #31699 R2-B) and a shipper's pair's row (#32692) keep their registration;
 * a package's own item is no declined row (`isOwnPackageItemRow`).
 */
function declinedStrangerRow(
    host: Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'shippedArtifactsOf'>,
    type: string, name: string, packageId: string | null | undefined, data: unknown,
    shipping?: ReadonlySet<string>,
): boolean {
    const bound = boundPackageOf(packageId);
    if (bound === undefined) return false;
    const shippers = [...(shipping ?? shippingPackageIds(host.shippedArtifactsOf(type, name)))];
    if (shippers.length === 0 || shippers.includes(bound)) return false;
    const installed = installedManifestsOfEngine(host.engine);
    if (shippers.some((shipper) => isPairOf(bound, shipper, installed))) return false;
    return host.declinesStoredRow(type, name, { type, package_id: bound, metadata: data } as never);
}

/**
 * [#44158] The sealed type (ADR-0131 D6) ADR-0150 does not address by
 * `(package, name)` whose stored row the hydrator still laid in the bare slot
 * of a name another package ships ({@link declinedStrangerRow}). A closed
 * list. `doc` is kept out by the envelope it would borrow
 * ({@link declinesBorrowedEnvelope}), `view` by its own rule (#22057), and a
 * `translation` is not sealed, so its stored rows are edits the reads serve.
 * ⛔ Never `position` or `capability`: the cold boot refuses such a row
 * (ADR-0048 N.3, `findEnvironmentHeldSecurityCatalogNames` in
 * `@objectstack/objectql`) by finding it in the registry, so a row kept out
 * here would let that boot start. While its package is disabled the reads
 * answer without it ({@link recordBareSlotRow}).
 */
const STRANGER_ROW_DECLINED_TYPES: ReadonlySet<string> = new Set(['form']);

export class ProtocolRegistryHydrationFacet {
    /**
     * Mirror an object-type overlay write into the in-memory engine
     * registry so subsequent CRUD finds the new schema. Idempotent and
     * safe to call after a successful persistence call. For the legacy
     * write path this is invoked BEFORE persistence (historical behavior
     * preserved); for the PR-10d.3 repository path it is invoked only
     * AFTER `put()` resolves successfully, so a failed write — DB error,
     * optimistic-lock conflict, validation failure — never leaks a
     * stale schema into the registry.
     *
     * ── OWNERSHIP KEY (#4636, maintainer ruling 2026-08-07, option B) ──
     *
     * The contributor is keyed by the row's REAL `package_id`, not by the
     * `'sys_metadata'` sentinel this used to hard-write. The sentinel
     * survives for exactly one case — a package-less write, which has no
     * real id to use.
     *
     * Why the key had to move (and not the other side): the ownership key
     * IS the package-filter key. `SchemaRegistry.getAllObjects(packageId)`
     * matches `contributor.packageId`, so an object created through
     * Studio's package workspace was invisible to its own package's filter
     * until something re-registered it. The written contract in
     * `objectql/src/registry.ts` (the `isTenantAuthored` header) already
     * said the real id is the key and the sentinel is a save-path-only
     * artefact; this makes the save path say the same thing.
     *
     * ── `_provenance: 'org'` IS STAMPED HERE, SERVER-SIDE ──
     *
     * On a COPY of the body, unconditionally — the request's own
     * `_provenance` is never consulted, and never wins.
     *
     * That is load-bearing, not defensive coding. `applyProtection` (spec)
     * stamps `_provenance: 'package'` whenever it is handed a package id
     * and the body has not already answered, and the registry's artifact
     * lookup reads exactly that key: a row registered under `app.<slug>`
     * with package provenance IS a code artifact as far as
     * `getArtifactItem` is concerned, so `isArtifactBacked` turns true and
     * `saveMetaItem`'s overlay gate refuses the NEXT write to it with
     * `not_overridable` — `object` declares `allowEnvironmentOverlay: false`.
     * Moving the key without the stamp therefore re-creates cloud#970 (an
     * app the user just built becomes silently un-editable) on the write
     * path, one save later instead of one restart later. Measured, not
     * assumed: see the reverse-verification limb in
     * `objectql/src/protocol-writepath-object-ownership.test.ts`.
     *
     * Client-supplied provenance cannot be trusted here:
     * `metadata-read-decorations.ts` deliberately does NOT strip
     * `_provenance`, so a Studio GET → PUT round-trip echoes whatever the
     * served document carried. Every row this method sees came out of a
     * `sys_metadata` write, which is tenant-authored by definition
     * (ADR-0010 `_provenance: 'org'`) — so the server states that fact
     * rather than reading it back from the caller. Same sentence the boot
     * re-hydration already writes for the same rows.
     */
    static async applyObjectRegistryMutation(host: Pick<ProtocolHost, 'classifyObjectContribution' | 'engine' | 'overlayPackageMismatchError' | 'packagelessAddress'>, request: { type: string; name: string; item?: any; packageId?: string | null }): Promise<ObjectRegistryRefusal | undefined> {
        // [#8862] The `&& request.type !== 'objects'` limb that stood here is
        // GONE. It did not merely admit a plural, it registered under one —
        // `registerItem` below mints the entry under the spelling that arrived
        // — which is the shape {@link canonicalMetaType}'s header blames for a
        // real prior bug (one plural read minted a plural entry and shadowed an
        // entire code-authored listing). It was measured DORMANT in #8862: the
        // sole caller {@link applyRegistryWriteThrough} has four, and every one
        // folds at its producer. Removing it makes a hypothetical fifth,
        // unfolded caller fail CLOSED — it does not register, and
        // `assertObjectRegistered` raises loudly — instead of silently minting
        // `registerItem('objects', …)`. What keeps a fifth caller from being
        // added unexamined is the call-site count pin in
        // `protocol.object-registry-write-through-spelling.test.ts`, not this
        // guard; the two are a pair.
        if (request.type !== 'object') return;
        // `request.type` is provably `'object'` on the line above, so this
        // mints the canonical key rather than whatever spelling arrived.
        host.engine.registry.registerItem(request.type, request.item, 'name');
        try {
            const layer = host.classifyObjectContribution(request.name, request.packageId);
            if (layer.kind === 'mismatch') {
                // Unreachable from `saveMetaItem`, which refuses this row at
                // the producer (D9.9) — but `applyRegistryWriteThrough` has
                // other callers (rollback, publish promotion), and registering
                // the layer anyway would put `sys_metadata` and the registry
                // back into the disagreement D9.9 exists to prevent.
                throw host.overlayPackageMismatchError(
                    request.name, layer.packageId, layer.ownerPackageId,
                    // [#23514] The row this registers is stored, and so is every
                    // other package's row the way out deletes (the one read this
                    // method awaits, on this refusal's branch only).
                    {
                        at: 'registry',
                        storedPackages: layer.ownerPackageId === 'sys_metadata'
                            ? (await host.packagelessAddress('object', request.name)).candidates
                            : [],
                    },
                );
            }
            host.engine.registry.registerObject(
                { ...(request.item as Record<string, unknown>), _provenance: 'org' } as any,
                layer.packageId,
                undefined,
                // [ADR-0029 D9.8] The KIND, chosen by asking the registry a
                // question it can answer: does a PACKAGED owner already hold
                // this name? Registering unconditionally as `'own'` is what
                // made this seam splice the packaged contributor out and
                // destroy the code definition at write time (#6853).
                layer.kind,
            );
        } catch (err: any) {
            console.warn(
                `[Protocol] registerObject failed for ${request.name}: ${err?.message ?? err}`,
            );
            // [#33005] …and handed back, so a door that answers success over
            // this write can say the object is not served
            // ({@link reportObjectRegistryRefusal}). Callers that answer no
            // receipt ignore it and keep the line above as their whole report.
            return { error: err };
        }
        return undefined;
    }

    /**
     * [ADR-0029 D9.9] The mis-bound overlay refusal.
     *
     * The overlay-uniqueness index keys on
     * `(type, name, organization_id, COALESCE(package_id, ''))` (ADR-0005
     * amendment, #6825), so `sys_metadata` can legitimately hold two active
     * rows for one `(type, name)` bound to two packages. For every other type
     * that is fine — two packages really can ship `page/home`. For `object` it
     * is not representable: `computeFQN` is identity, so the registry holds
     * exactly one entry per object name and could never serve two. Refusing
     * the mis-bound row is what keeps the two stores in agreement instead of
     * letting `sys_metadata` describe a shape the registry cannot hold.
     */
    static overlayPackageMismatchError(name: string, rowPackageId: string, ownerPackageId: string,
        /** [#23514] The state the refusal answers, for a `'sys_metadata'` sentinel owner only. */
        unboundOwnerState: UnboundOwnerRefusalState = {},): Error {
        // [#23514] An owner keyed by the sentinel is owned by no package, so
        // this prescription's "bind it to the owner" has nothing to name.
        if (ownerPackageId === 'sys_metadata') {
            return ObjectStackProtocolImplementation.unboundOwnerPackageRefusal(name, rowPackageId, unboundOwnerState);
        }
        const { hidden } = unboundOwnerState;
        const [rowHidden, ownerHidden] = [hidden?.(rowPackageId) !== undefined, hidden?.(ownerPackageId) !== undefined];
        const err: any = new Error(
            `Cannot layer object '${name}': the overlay is bound to `
            + `${holderPhrase(rowPackageId, hidden, `package '${rowPackageId}'`)}, but the object is owned by `
            + `${holderPhrase(ownerPackageId, hidden, `package '${ownerPackageId}'`)}. `
            + `An object has exactly one registry entry, so it can carry exactly one overlay layer — bind the `
            + `customization to ${ownerHidden ? 'the package that owns the object' : `'${ownerPackageId}'`}, or have `
            + `${rowHidden ? 'the package the overlay is bound to' : `'${rowPackageId}'`} extend the object instead. `
            + `See docs/adr/0029-kernel-object-ownership-and-platform-objects-decomposition.md.`,
        );
        err.code = 'OBJECT_OVERLAY_PACKAGE_MISMATCH';
        err.status = 422;
        if (!rowHidden) err.packageId = rowPackageId;
        if (!ownerHidden) err.ownerPackageId = ownerPackageId;
        err.docs = 'docs/adr/0029-kernel-object-ownership-and-platform-objects-decomposition.md';
        return err;
    }

    /**
     * Register ONE active overlay body into the engine's SchemaRegistry.
     *
     * The single implementation shared by the READ-side hydration
     * (`getMetaItems`) and the WRITE-side write-through
     * ({@link applyRegistryWriteThrough}) — #4521. Two copies of this rule
     * would let a read and a write leave the registry in two different
     * states for the same row, which is the class of bug the write-through
     * exists to close.
     *
     * Graft the artifact's protection envelope onto the overlay body BEFORE
     * registering: the plain-key entry written here shadows the packaged
     * artifact on `registry.getItem`, and a bare overlay body would strip
     * `_lock`/`_packageId`/`_provenance` from every registry-direct reader
     * (ADR-0010 §3.3 — an overlay must never loosen a packaged lock).
     * ADR-0048 (#1828) — scope the artifact lookup to the row's OWN package
     * so a colliding overlay no longer grafts the first-registered package's
     * provenance/lock onto another package's row.
     *
     * ── [#6602] THE ROW-SCOPE GATE LIVES HERE, AND ITS ARGUMENT IS REQUIRED ──
     *
     * ADR-0005 (revised 2026-05): **only env-wide rows enter the process-wide
     * SchemaRegistry** (ADR-0131 D7: a legacy organization's row is left out
     * at the read, {@link findEnvironmentRows}).
     * Per-org overlays are served on demand by `getMetaItem` /
     * `getMetaItems` and never grafted into the shared registry, because that
     * registry has exactly one plain key per `(type, name)` and no org
     * dimension to hold them apart.
     *
     * Boot already obeyed this — `loadMetaFromDb` filters
     * `organization_id: null` and states the rule in its own comment — but
     * the two RUNTIME seams did not: {@link applyRegistryWriteThrough} gated
     * on `environmentId` alone (its TSDoc claimed the rule and the code said
     * nothing about org), and the `getMetaItems` hydration loop walked the
     * merged env-wide + org record set. Measured on an unscoped kernel, an
     * org-scoped `view` write landed in the registry under the plain key, and
     * one org-scoped listing call did the same — so org B's next listing
     * started from org A's body (#6602).
     *
     * `organizationId` is therefore a REQUIRED parameter and not an optional
     * one: an omitted org would default to "env-wide" and reinstate the exact
     * hole, whereas a required one makes every caller state the row's scope.
     * Declared = enforced, at the ONE choke point all three hydration callers
     * (boot, read-side, write-through) already share — a fourth caller cannot
     * forget a gate it has to answer to compile.
     *
     * The KERNEL-scope gate (`environmentId === undefined`) deliberately
     * stays with the callers: that is a fact about the kernel this protocol
     * instance serves, not about the row in hand.
     *
     * Resolves to whether the row is live in this registry's view: registered,
     * or answered from its row as the section below states. Org-scoped rows,
     * bodies without a `name`, and registry doubles without `registerItem`
     * are no-ops and resolve to `false`. The boot's page report reads it.
     *
     * [#23198] Asynchronous because a view container's expansion ends in
     * {@link reconcileViewExpansions}, which heals each name the row no longer
     * expands to through the delete's walk, and that walk reads the
     * MetadataService. Everything up to that point still runs before the
     * first `await`, the type assert below included, and every caller awaits
     * it, so a refusal reaches the same `catch` it reached before.
     *
     * ## [#22057] A VIEW row bound to one package, never under a name another ships
     *
     * The registry keeps one bare slot per name, and `SchemaRegistry.getItem`
     * answers it ahead of every package's own entry, whichever package the read
     * names. ADR-0005 gives that slot to a package-less row, which overlays the
     * item of the name in every package. A view row bound to a package
     * (ADR-0048) overlays that package's view alone, and under the bare name it
     * answered every package's read of the name. Where another package also
     * ships the name, the by-name read naming that package found no row of its
     * own, expanded nothing, and served this row's body at the registry step,
     * under the other package's envelope, while the list served that package's
     * own view. Measured on an unscoped kernel after a save, and on either
     * kernel after a cold boot (`loadMetaFromDb` hydrates through this method on
     * every kernel).
     *
     * Such a view row is not registered, which is #21980's shape for an
     * expansion ({@link hydrateExpandedViewItems}), and for the same reason it
     * is safe there: no reader outside this class reads a view's bare entry.
     * The reads answer the row from its row on every kernel
     * ({@link findServedOverlayRow}): for its own package, and for a read naming
     * no package. The list merges it into its package's slot. An aggregated
     * container row still has its expansions judged one by one. The
     * environment-scoped kernel's running answer was already this one, because
     * it registered nothing on a save then ([#23298]: a kernel that hydrates
     * its own store now registers a save as its boot does, by this rule).
     *
     * ⛔ This rule is `view` only, judged on the canonical type. Every other type
     * registers as before, save the borrowed-envelope rule below: a row bound
     * to one package, of a name two packages ship, holds the bare entry with
     * its own body and its own package's envelope (#4624, ADR-0048, pinned in
     * `objectql`'s `protocol-boot-hydration-scoped.test.ts`).
     * Registry readers that name no package read those entries (the declared
     * security-metadata bootstraps, the action router, the picklist read), and
     * which body they should see for such a name is not ruled here. A
     * package-less view row, and a view row of a name only its own package
     * ships or no package ships, register as before too.
     *
     * ## [#29600] …and a dashboard, report or email-template row never wears another package's envelope
     *
     * A row of these three types bound to a package that ships no artifact of
     * its name (or bundle member), under a name another package ships, is not
     * registered either ({@link declinesBorrowedEnvelope}), unless it is that
     * package's own item ({@link takesOwnPackageSlot}). The artifact lookup
     * falls back to the package that ships the name, so the bare entry wore
     * THAT package's envelope (`_packageId`, `_provenance: 'package'`) and the
     * per-package layer listed it as that package's own item: after a `.custom`
     * pair published its declared override of a base's dashboard, the base's
     * layer (and with it the base's export) carried two items of the name.
     * Every protocol read of these types answers such a row from the row
     * itself — the by-name read, the effective list, the layered read and the
     * pair's per-package layer — so they served the same body before and
     * after, measured for each reader. What changes is the registry-direct
     * read of the name, which answers the shipping package's own item.
     *
     * ⛔ Those three types, and [#29613] `page`, `app`, `dataset`, `doc`,
     * `book` and [#30062] `mapping`, whose reads serve a pair's declared override from its row since
     * {@link declinesStoredRow} admits it. A row of a package that ships its own
     * artifact of the name keeps its bare entry (#4624). `flow` registers with
     * no artifact envelope (below).
     *
     * ## [#23233] The entry carries the row's package binding
     *
     * The registered body is stamped with the row's package binding as
     * `_packageId` ({@link withRowBinding}), as `getMetaItems` stamps it from
     * the row's `package_id` before it hydrates. This hydrator is the one the
     * boot and the write-through share, so every registration of a stored row
     * now names the package the row is bound to, not only the one a list read
     * makes. Before this, the write-through and the boot registered a runtime
     * package's body with no `_packageId`, and every registry reader that takes
     * the owner from it (the security catalog, and through it the `everyone`
     * suggestion of an `isDefault` set) saw the item as unowned: on a host
     * kernel until the next list read, and on an environment kernel that
     * hydrates its own store until never. ⛔ No owner is derived: the binding is
     * only read, and since #28673 the column wins over the body — a body that
     * names a different `_packageId` has it replaced by the row's binding, and
     * a row with no binding has a body stamp dropped, so it stays unowned. An
     * artifact's envelope still wins over the stamp
     * ({@link mergeArtifactProtection}). The expansions of a view container are
     * registered from the stamped row too ({@link hydrateExpandedViewItems}).
     *
     * ## [#9111] `type` is an ASSERTED input, not a silently-trusted one
     *
     * The spelling handed in is the spelling the registry entry is minted
     * under — `registerItem(type, …)` below, and the same `type` again in
     * {@link hydrateExpandedViewItems}. Until this assert the parameter was a
     * bare `type: string` with a load-bearing "callers must fold" contract
     * that lived in no type, no signature and no check. That family has cost
     * four cards (#8820, #8862, #9009, #9111); this is the fifth rediscovery
     * not happening.
     *
     * **Measured across every producer before asserting** (the card's phase 1
     * — six routes, and the read side FIRST, because #9157 had just falsified
     * "every `/meta` entry point folds" one function over):
     *
     *  1. `getMetaItems` (read-side hydration)   — `canonicalizeMetaRequestType`
     *  2. `saveMetaItem` → write-through         — `canonicalizeMetaRequestType`
     *  3. `rollbackMetaItem` → write-through     — `canonicalizeMetaRequestType`
     *  4. `promoteDraftForPublish` → write-through — `PLURAL_TO_SINGULAR`, but
     *     both its callers are covered: `publishMetaItem` folds at the
     *     boundary, and `publishPackageDrafts` is pre-empted by #8908's
     *     `STORED_TYPE_NOT_CANONICAL` pre-flight ({@link isNonCanonicalStoredType}).
     *  5. `revertCommit` → write-through         — `PLURAL_TO_SINGULAR[it.type]`
     *     over a STORED commit-item type. Was **unguarded**; since #9174 the
     *     restore limb carries its own `STORED_TYPE_NOT_CANONICAL` pre-flight,
     *     so this producer no longer reaches the assert for that class.
     *  6. `loadMetaFromDb` (boot)                — `PLURAL_TO_SINGULAR[record.type]`
     *     over a STORED row type. **Unguarded.**
     *
     * Routes 5 and 6 fold through the MANIFEST-COLLECTION map, which is
     * TOLERANT AND INCOMPLETE in exactly the way #9161 named one seam over: it
     * resolves the plurals that were never the hazard and passes through the
     * six spellings whose types are not stack collections (`fields`, `seeds`,
     * `external_catalogs`, `externalCatalogs`, `translations`,
     * `email_templates`). For those the fold is a NO-OP and the raw spelling
     * reaches `registerItem` — a second registry namespace for an item that has
     * a canonical home, invisible to every canonical read.
     *
     * DORMANT for live traffic, and that is a measurement, not an assumption:
     * the only `sys_metadata` writer that stamps a caller-chosen `type`
     * (`saveMetaItem`'s `repo.put`) folds at the boundary, so no live write can
     * mint such a row. The population that reaches routes 5 and 6 is pre-#7894
     * AT-REST residue, which is real and which nothing rewrites on upgrade.
     *
     * ⛔ The refusal is an ASSERT and deliberately NOT a fold. Folding here
     * would be the tolerant lookup below a folding boundary that
     * {@link canonicalMetaType}'s header has rejected since #4432 — and it
     * would do something worse than dilute a contract: a pre-#7894 row exists
     * BECAUSE `PUT /meta/fields/…` slipped past the lock that answers
     * `PUT /meta/field/…` with 403 NOT_OVERRIDABLE. Quietly folding it into the
     * canonical key at boot would honour, process-wide, precisely the override
     * #7894 closed the door on. Refusing leaves the row exactly as unreachable
     * as it is today and says so out loud instead.
     *
     * Loudness per route, since neither is a `/meta` request with a caller to
     * answer to: at boot the throw is caught by `loadMetaFromDb`'s per-record
     * handler, so the row is counted in `errors` and named in a warning
     * (registering nothing was already the honest outcome — a `'fields'` entry
     * serves no reader); on the write-through it degrades to
     * {@link applyRegistryWriteThrough}'s best-effort `console.warn`, which is
     * correct there and not a softened assert — the row is already persisted,
     * and #4521's contract is that a registry hiccup must never fail a
     * committed write. [#9174] Correct, and still less informative than the two
     * at-rest doors that name this class on the wire — which is why
     * {@link revertCommit}, the one producer that could reach this seam with the
     * class, now refuses it up front instead of arriving here.
     *
     * ⚠️ This assert touches NO audit row, NO commit record and NO repository
     * key. It is scoped to the registry mint door, and no producer's spelling
     * is changed by it — so #8908's `AUDIT_TYPE_NOT_CANONICAL` ruling (which
     * requires the caller's spelling to reach the audit writer unfolded, and to
     * fail loudly at 500 when it is wrong) is untouched in both directions.
     *
     * What it cannot refuse, by construction: a canonical type (no canonical
     * spelling folds elsewhere), and a plugin-registered or otherwise
     * unrecognised kind — {@link canonicalMetaType} is the identity for
     * anything the static map does not carry, so a runtime kind the platform
     * has never heard of can never trip this gate.
     */
    static async hydrateOverlayIntoRegistry(host: Pick<ProtocolHost, 'anotherPackageShips' | 'declinesStoredRow' | 'engine' | 'expandRuntimeViewContainer' | 'hydrateExpandedViewItems' | 'hydrateOverlayIntoRegistry' | 'lookupArtifactItem' | 'packagedArtifactOwner' | 'registerStoredObjectExtension' | 'restoreArtifactRegistryView' | 'shippedArtifactsOf'>, type: string,
            data: unknown,
            options: HydrationOptions,): Promise<boolean> {
        // [#9111] See the header: the mint door asserts, the caller folds.
        // Placed FIRST, ahead of every no-op return below, so the contract is
        // judged on the spelling itself rather than on whether this particular
        // row happened to be registrable — a caller that stops folding must not
        // be able to hide behind an org-scoped or nameless body.
        const canonicalType = canonicalMetaType(type);
        if (canonicalType !== type) {
            const err: any = new Error(
                `Refusing to register a SchemaRegistry overlay entry under `
                + `the non-canonical metadata type '${type}' (canonical: '${canonicalType}'). The registry `
                + `holds exactly one plain key per (type, name) and every reader addresses it through the `
                + `'/meta' boundary, which folds — an entry minted under '${type}' is a second namespace no `
                + `canonical read, listing or declaration lookup can reach. Fold the type at the `
                + `producer (canonicalMetaType), not here; see this method's header for why the mint door `
                + `refuses instead of folding.`,
            );
            err.code = 'REGISTRY_TYPE_NOT_CANONICAL';
            err.status = 500;
            throw err;
        }
        // [#6602] ADR-0005 — a per-org overlay is served on demand, never
        // grafted into the registry every org in this process shares.
        if (options.organizationId !== null && options.organizationId !== undefined) return false;
        // [#28574] An `object_extension` row registers as its package's
        // `'extend'` contributor of the object it names, never as an item:
        // the body carries `extend`, not `name`. The boot hydration
        // ({@link loadMetaFromDb}) and the read-side hydration reach it here.
        // See {@link registerStoredObjectExtension}.
        if (canonicalType === OBJECT_EXTENSION_TYPE) {
            return host.registerStoredObjectExtension(data, options.packageId);
        }
        // [#39536] Its twin: a `picklist_extension` row registers as its
        // package's contribution to the list it names, never as an item.
        if (canonicalType === PICKLIST_EXTENSION_TYPE) {
            return registerStoredPicklistExtension(
                (host.engine as { registry?: PicklistExtensionRegistry } | undefined)?.registry, data, options.packageId,
            );
        }
        // [ADR-0168 D3.2] A `position_extension` row registers as an item of
        // its type under the position it adjusts (its body carries `extend`,
        // not `name`), stamped with its pair — an unreadable body included,
        // which the security catalog reads as such (D4.7).
        if (canonicalType === POSITION_EXTENSION_TYPE) {
            return registerStoredPositionExtension(
                (host.engine as { registry?: PositionExtensionRegistry } | undefined)?.registry, data, options.packageId,
            );
        }
        // [ADR-0168 D3.3] …and a `permission_extension` row, under the set it
        // adjusts — an unreadable body included, which closes the set (D4.7).
        if (canonicalType === PERMISSION_EXTENSION_TYPE) {
            return registerStoredPermissionExtension(
                (host.engine as { registry?: PermissionExtensionRegistry } | undefined)?.registry, data, options.packageId,
            );
        }
        if (!data || typeof data !== 'object' || !('name' in data)) return false;
        const registry: any = (host.engine as any)?.registry;
        if (!registry || typeof registry.registerItem !== 'function') return false;
        // [#22057] See the header: a view row bound to one package is not
        // registered under a name another package ships. Its expansions are
        // judged by their own names. ⛔ View only.
        const bound = canonicalType === 'view' ? boundPackageOf(options.packageId) : undefined;
        if (bound !== undefined && host.anotherPackageShips(type, String((data as any).name), bound)) {
            // [#42032, contract review 7845757790 M1] …and is recorded, so the
            // uninstall of the package whose artifact answers the name, or of
            // the row's own package, hands it back ({@link recordDeclinedViewRow}).
            recordDeclinedViewRow(registry, {
                host, type, canonicalType, name: String((data as any).name), member: bundleMemberOf(type, data), data,
                options: { packageId: options.packageId, organizationId: options.organizationId },
            });
            await host.hydrateExpandedViewItems(type, data, options);
            return true;
        }
        // [#32568, ADR-0126 Regime C, epic ruling 6817768147] A package-less
        // row the reads decline, of a type ADR-0150 addresses by `(package,
        // name)` (a sealed managed item's stored row), is not registered.
        // Registered, it took the first holder's slot under that holder's
        // envelope, so one stored row was served as that holder's own item
        // after a hydration and declined before it. [#43916] A `form`, which
        // ADR-0150 does not address so, is judged here too, as the sealed
        // sibling type it is ({@link SEALED_SIBLING_TYPES}). ⛔ Not a flow: its tenant
        // row registers as it is, without the envelope (below), so the boot
        // pull reports it (#20913).
        const rowName = String((data as any).name);
        const scoped = isPackageScopedType(canonicalType);
        // [#38952, ruling 7380913307 (B), ADR-0131 D6, ADR-0150 D4] …and a
        // package-less `doc` row beside exactly ONE enabled holder of its name:
        // it is that holder's unserved leftover (a vendor doc edited in place
        // before the seal), never the environment's own item, so it is declined
        // by the same judgment ({@link declinesLeftoverDocRow}, which the heal
        // at a late install, enable, disable or uninstall asks too, #40387,
        // #40496). Registered,
        // it took the bare slot under the holder's envelope, and the registry's
        // reads served its body as the holder's doc. A `doc` is no type ADR-0150
        // addresses by `(package, name)`, so the guard above never reached it.
        // ⛔ One enabled holder only: beside two or more, the row is the
        // environment's own item (`environmentDoc` below); a stamp-less
        // registration with no stored row never reaches this hydrator.
        const leftoverDocRow = canonicalType === 'doc' && !options.packageId
            && declinesLeftoverDocRow(host, registry, rowName, data);
        // A copy of the row registered before the package arrived (the
        // write-through of a save the seal did not refuse yet) is healed by the
        // one heal walk (#23198), so the registry answers the package's item
        // whichever came first. The walk re-hydrates the stored rows, and this
        // row then finds no copy of its own, so it stops there.
        if (leftoverDocRow || ((scoped || SEALED_SIBLING_TYPES.has(canonicalType)) && canonicalType !== 'flow' && !options.packageId && host.declinesStoredRow(type, rowName, { type, package_id: null, metadata: data }))) {
            // [#34402 R2, seat L2 7701777582 M1, 7704344496 M2] The heal is for
            // THIS row's copy, a package-less one: a tenant-authored entry bound
            // to no package. `getItem` answers the bare slot first, where that
            // copy stands (registered before a package shipped the name), and
            // otherwise the overlay tier, where another package's own item of
            // the name stands tenant-authored under its package: counted, it
            // sent the walk to re-register that item and meet it again without
            // end. A package-less `action` copy can stand on another owner
            // key's slot instead, which the walk retires too. A `doc` row is
            // judged as before: it has no own item and no overlay tier.
            const answered = registry.getItem?.(type, rowName);
            const packagelessCopy = (entry: unknown): boolean => isTenantAuthored(entry)
                && boundPackageOf((entry as { _packageId?: unknown } | undefined)?._packageId) === undefined;
            // [#34402 R2 seat L2 7706620929 N7] The other owner keys' slots
            // are read for this name alone (`packagelessActionsAsideOf`), never
            // by listing every action: a declined package-less action row
            // asks it on every boot load and unscoped list read.
            const healsOwnCopy = leftoverDocRow
                ? isTenantAuthored(answered)
                : packagelessCopy(answered) || (canonicalType === 'action' && typeof registry.packagelessActionsAsideOf === 'function'
                    && registry.packagelessActionsAsideOf(rowName).some(packagelessCopy));
            if (healsOwnCopy) {
                await host.restoreArtifactRegistryView(type, rowName, null, null, bundleMemberOf(type, data));
            }
            // [#40496] …and a declined `doc` row, or one of a sealed sibling
            // type, is recorded too, so the install, enable, disable or
            // uninstall after which the judgment no longer declines it hands
            // it back here ({@link recordPackagelessDocRow}).
            if (leftoverDocRow || SEALED_SIBLING_TYPES.has(canonicalType)) {
                recordPackagelessDocRow(registry, canonicalType, rowName, { host, data, registered: undefined });
            }
            return false;
        }
        // [#34402 R2, #41151] …and so is a row the reads decline that is bound
        // to a package that neither ships the name nor is a shipper's
        // customization pair ({@link declinedStrangerRow}).
        // [#34402 R2, L1-a 7699249129 R1] The stranger arm retires the row's
        // OWN package's overlay slot, and only it. A copy registered there
        // before the row became a stranger (its package's own item, until
        // that package was uninstalled and so meets every holder) is what
        // `getItem` answers first, so the package-less arm's walk above,
        // which names no package, left it in place and re-hydrated the same
        // row without end. Named, the walk retires the slot
        // (`removePackageOverlaySlots`) and the next pass finds no
        // tenant-authored entry, as a restart registers none.
        // [#41341] A FLOW row takes this arm too. Registered by name, the
        // stranger's row stood in the bare slot stamped with its own package,
        // so the registry counted that package as a second holder of the name
        // (ADR-0150 D4), the flow-name resolver refused the bare name (D3) and
        // the shipper's own flow was armed at no step. As a holder, its package
        // was also an address the exact read admitted, so `?package=` the
        // row's package served the declined row's body; that address now
        // answers no item (a narrowing). Unlike the package-less arm above,
        // there is no receipt to keep: the boot pull never reported such a
        // row (it armed nothing).
        // [seat L2 7701777582 N2] One read of the name's shipping set per
        // bound row, for this arm and the own-item verdict below.
        const rowShippers = scoped && boundPackageOf(options.packageId) !== undefined
            ? shippingPackageIds(host.shippedArtifactsOf(type, rowName))
            : undefined;
        // [#44158] …and so is such a row of a `form`
        // ({@link STRANGER_ROW_DECLINED_TYPES}).
        // Registered, it wore the shipper's envelope in the shipper's slot, so
        // every read of the shipper's item answered another package's body,
        // the row of a disabled package included.
        if ((scoped || STRANGER_ROW_DECLINED_TYPES.has(canonicalType)) && declinedStrangerRow(host, type, rowName, options.packageId, data, rowShippers)) {
            const strayPackage = boundPackageOf(options.packageId)!;
            const slotted = typeof registry.getPackageScopedItem === 'function'
                ? registry.getPackageScopedItem(canonicalType, rowName, strayPackage, bundleMemberOf(type, data))
                : undefined;
            if (isTenantAuthored(slotted) && (slotted as { _packageId?: unknown })._packageId === strayPackage) {
                await host.restoreArtifactRegistryView(type, rowName, null, strayPackage, bundleMemberOf(type, data));
            }
            return false;
        }
        // [#23074] The artifact of the row's OWN bundle member: an overlay of
        // a member the package does not ship has none, so it registers as the
        // tenant row it is ({@link mergeArtifactProtection}). It used to take
        // the bundle's artifact canonical-first, and a `zh-CN` overlay beside
        // a shipped `en-US` was registered wearing that envelope, which every
        // registry reader then took for the package's own `zh-CN` artifact.
        // [#32568, epic ruling 6817768147] A package-less row of such a type
        // borrows no envelope through a lookup naming no package, which
        // answered the FIRST package that registered the name: it wears its
        // one holder's, and with two or more holders none, registering as the
        // environment's tenant row that each holder's exact read judges
        // (ADR-0150 D4). ⛔ Never a pick between two.
        // [#32692] A customization pair's row of a two-holder name wears the
        // envelope of the holder it customizes ({@link pairRowEnvelopeHolder}),
        // never the first-registered holder's that a lookup scoped to the pair
        // id falls back to; one that binds to no holder is declined. ⛔ Only
        // the types {@link judgesRowHolder} names.
        // [#34402 ruling A, #41151] A row that is its package's OWN item of
        // the name (`isNameHolderRow`: a package another package
        // ships the name beside, with no claim on that package) is judged by
        // no holder: it wears no shipper's envelope, takes its own package's
        // overlay slot below, and so never stands in a shipper's slot.
        // A FLOW no package ships takes its own package's slot too (#42773);
        // both readings are {@link takesOwnPackageSlot}'s.
        const ownItem = rowShippers !== undefined
            && takesOwnPackageSlot(host.engine, canonicalType, rowName, { package_id: options.packageId, metadata: data }, rowShippers);
        const judged = scoped && !ownItem && judgesRowHolder(canonicalType);
        const pairHolder = judged
            ? pairRowEnvelopeHolder(registry, canonicalType, options.packageId, rowName, data)
            : NOT_A_PAIR_ROW;
        if (pairHolder === null) return false;
        const envelopePackage = pairHolder !== NOT_A_PAIR_ROW
            ? pairHolder
            : options.packageId ?? (scoped ? soleHolderOf(registry, canonicalType, rowName) : undefined);
        // [#34417, ruling 6942962369] …and a package-less `doc` row of a name
        // two or more packages ship wears none either: it is the environment's
        // own item, which answers first on every read naming no package, and
        // never one holder's. A `doc` is no type the registry reads by package,
        // so the lookup naming no package grafted the FIRST registered
        // holder's envelope onto it, and that holder's exact address then
        // served the environment's row under its name while the bare doors
        // refused naming both.
        const environmentDoc = canonicalType === 'doc' && !options.packageId
            && [...shippingPackageIds(host.shippedArtifactsOf(type, rowName))].length > 1;
        // [#40387, ruling 7520215027 (A)] …and a package-less `doc` row of a
        // name no ENABLED package holds wears none either, whether no package
        // ships the name or every holder is disabled (ADR-0150 D3: a disabled
        // package holds no name). The lookup naming no package answered the
        // disabled holder's artifact, and the row registered under that
        // holder's envelope: after the enable the registry's reads served the
        // row's body as the holder's own doc, and no hydration healed it, since
        // the entry no longer read as tenant-authored. It registers as the
        // environment's tenant row and is recorded below, so the enable or
        // install that serves one holder takes it down.
        const noDocHolderServed = canonicalType === 'doc' && !options.packageId
            && (registry.packageScopedHoldersOf?.('doc', rowName) ?? []).length === 0;
        // [#33127 heal 2, #32354] …and a package-less row of a healed overlay
        // type ({@link HEALED_OVERLAY_TYPES}) whose every holder is disabled
        // wears none: a disabled package holds no name, so no holder is served
        // to claim the row, and the lookup naming no package answered the
        // first registered holder's artifact although that package is off.
        // Worn, it withheld the environment's own row on the bare door with
        // its holder, and the hydrator recorded no envelope, so the next
        // enable had nothing to build again. It registers as the environment's
        // tenant row and is recorded ({@link recordSoleHolderEnvelope}), so the
        // enable that serves one holder builds it under that holder's envelope.
        const noHolderServed = !options.packageId && envelopePackage === undefined && scoped
            && HEALED_OVERLAY_TYPES.has(canonicalType) && holdersOfEvery(registry, canonicalType, rowName).length > 0;
        // [ADR-0150 D2] A stored permission row wears its own package's
        // envelope only ({@link ownPermissionEnvelope}), never the envelope of
        // another namespace's set the lookup falls back to.
        const artifact = ownItem || envelopePackage === null || environmentDoc || noHolderServed || noDocHolderServed ? undefined : ownPermissionEnvelope(registry, canonicalType, boundPackageOf(options.packageId), host.lookupArtifactItem(
            type, (data as any).name, envelopePackage ?? undefined, bundleMemberOf(type, data),
        ));
        // [#29600] See the header: a dashboard, report or email-template row
        // bound to a package that ships no artifact of its name, under a name
        // another package ships, is not registered under the bare name, where
        // it would wear that other package's envelope. Its reads answer it from
        // its row. ⛔ Those three types, and [#29613] page, app, dataset, doc, book and [#30062] mapping.
        if (declinesBorrowedEnvelope(canonicalType, options.packageId, artifact)) return true;
        // [#32692, ADR-0150 D4] …and for the types {@link judgesRowHolder}
        // names, a row naming a package that holds no item of the name, while
        // two or more other packages hold it, wears no holder's envelope
        // either: it is declined, as the package-less row is
        // ({@link namesNoHolderAmongMany}).
        if (judged && namesNoHolderAmongMany(registry, canonicalType, options.packageId, rowName)) return false;
        // [#16702] Say what this row IS before the artifact envelope is grafted
        // on top of it. Every body reaching this hydrator came out of a
        // `sys_metadata` write and is therefore tenant-authored by definition
        // (ADR-0010 `_provenance: 'org'`) — the same sentence the `object`
        // branches of this class already write, said once here for every OTHER
        // type. It makes rows ALREADY poisoned at rest harmless without
        // rewriting them, and it covers the column path the write-door strip
        // cannot reach: `getMetaItems` re-stamps `_packageId` onto the body
        // from the row's `package_id` COLUMN a few frames up, before handing it
        // here. ⚠️ BEFORE the merge, never after — where a real artifact
        // exists its envelope must still win (ADR-0010 §3.3), and it does,
        // because {@link mergeArtifactProtection} overwrites `_provenance` last.
        //
        // [#20913, ADR-0126 §2] ⛔ Not for a FLOW. `flow` is Regime C: no
        // overlay read path, so a stored flow row is never the artifact's
        // overlay and the artifact's envelope is not its to wear. Grafted, a
        // stored row of a shipped flow name read as the package's own entry —
        // the boot pull's precedence could not tell the two contenders apart,
        // and its receipt rendered both as the package. Registered as the
        // tenant row it is, it is reported as one and never armed.
        const envelope = canonicalType === 'flow' ? undefined : artifact;
        const registered = mergeArtifactProtection(type, stateTenantAuthorship(withRowBinding(data, options.packageId)), envelope);
        // [#28412, ADR-0146 D9 item 1] …and a stored FLOW row's own binding,
        // the `package_id` column, travels with the body the boot pull reads
        // ({@link bindStoredRow}): the pull arms the shipping package's
        // declared override over the loader's body only when the column, not
        // a stamp in the body, binds the row to that package's `.custom` pair.
        if (canonicalType === 'flow') bindStoredRow(registered, options.packageId ?? null);
        // [#34402] …and an own item's flow row contests no shipper's bare
        // slot: it takes its own package's overlay slot below.
        if (canonicalType === 'flow' && !ownItem) {
            // [#28717] …and the shipping package's declared override keeps the
            // name's one bare slot over any other stored row of the name, in
            // whatever order the store reads them, so the boot pull arms it
            // from the first pull. The row that loses stays stored and is
            // carried on the override's body for the boot pull to name
            // ({@link incomingTakesStoredFlowSlot}).
            const held = typeof registry.getItem === 'function'
                ? registry.getItem(type, String((data as any).name))
                : undefined;
            // [#32613, ADR-0150 D4] …judged against EVERY package that ships
            // the name, each by its own pair, never only the bare-name owner
            // (the first holder to register): a second holder's declared
            // override is its package's override too, and a package-less row
            // read after it no longer drops it from the boot pull.
            const name = String((data as any).name);
            const shippers = new Set<string>(shippingPackageIds(host.shippedArtifactsOf(type, name)));
            const owner = host.packagedArtifactOwner({ type, name });
            if (typeof owner === 'string' && owner !== '') shippers.add(owner);
            if (!incomingTakesStoredFlowSlot(held, registered, shippers, installedManifestsOf(registry))) return true;
        }
        // [#33127, ADR-0150 D4] A row bound to a package takes that package's
        // overlay slot ({@link takesPackageOverlaySlot}), so each stored row of
        // the name keeps its own entry and each package's exact read serves its
        // own, in every save and hydration order.
        const rowPackage = boundPackageOf(options.packageId);
        const overlaySlot = rowPackage !== undefined && (takesPackageOverlaySlot(canonicalType) || ownItem);
        // [#34402 R2, seat L2 7701777582 S4] A type that takes a package's
        // overlay slot only while the row is an own item keeps the row under
        // one key, as a restart does: the row's copy under the other key, left
        // by the state before (registered by name while no package shipped the
        // name, or in the slot while one did and has since been uninstalled),
        // is retired first.
        // [seat L2 7704344496 N5] Only a type an own item is judged for can hold such a slot.
        if (rowPackage !== undefined && !takesPackageOverlaySlot(canonicalType) && isNameHolderType(canonicalType)) {
            const rowMember = bundleMemberOf(type, data);
            if (overlaySlot) {
                const bare = registry.getItem?.(type, rowName, undefined, rowMember);
                if (isTenantAuthored(bare) && (bare as { _packageId?: unknown })._packageId === rowPackage) {
                    registry.removeOverlayEntry?.(type, rowName, rowMember);
                }
            } else if (typeof registry.removePackageOverlaySlots === 'function') {
                registry.removePackageOverlaySlots(canonicalType, rowName, rowMember, (id: string) => id === rowPackage);
            }
        }
        registry.registerItem(type, registered, 'name' as any, undefined, overlaySlot ? { storedRowPackage: rowPackage } : undefined);
        // [ADR-0150 D3] …and which package the row in the bare slot is bound to
        // is recorded, so the reads can answer as without it while that package
        // is disabled ({@link recordBareSlotRow}). ⛔ Never declined here: the
        // cold boot looks for the row in the slot, and an enable serves it.
        if (!overlaySlot) recordBareSlotRow(registry, type, rowName, bundleMemberOf(type, data), options.packageId, registered);
        // [ADR-0146 D9] …and a declared `action` override whose base has not
        // registered yet is recorded, so the base's install lays it under the
        // base's envelope ({@link recordAwaitingOverride}).
        if (canonicalType === 'action' && overlaySlot && rowPackage !== undefined) {
            recordAwaitingOverride(registry, host, rowName, rowPackage, registered);
        }
        // [#32820] A package-less row wearing the envelope of the one holder
        // served now is recorded, so an enable serving a second holder builds
        // it again ({@link healSoleHolderEnvelopes}); any other registration
        // of the key forgets it. [#33127] A package overlay slot is another key.
        const member = bundleMemberOf(type, data);
        // [#40387, ruling 7520215027 (A)] …and a package-less `doc` row in the
        // bare slot, so a later install, enable, disable or uninstall that
        // leaves one enabled holder of its name takes it down, and [#40496]
        // one that then leaves none or two or more puts it back
        // ({@link recordPackagelessDocRow}); any other registration of the
        // name forgets it.
        // [#40496] …and so is a package-less row of a sealed sibling type,
        // which a later install of a package that ships its name declines.
        if ((canonicalType === 'doc' || SEALED_SIBLING_TYPES.has(canonicalType)) && !overlaySlot) {
            recordPackagelessDocRow(registry, canonicalType, rowName, !options.packageId ? { host, data, registered } : undefined);
        }
        if (!overlaySlot) recordSoleHolderEnvelope(registry, envelopeKey(type, rowName, member),
            !options.packageId && HEALED_OVERLAY_TYPES.has(canonicalType)
                && ((typeof envelopePackage === 'string' && envelope) || noHolderServed)
                ? { host, type, canonicalType, name: rowName, member, data, holder: noHolderServed ? undefined : envelopePackage as string, registered }
                : undefined);
        // [#37500] …and any bare-slot row of the ruled overlay types wearing a
        // package's envelope, so that package's uninstall hands it back here
        // ({@link recordLentEnvelope}); one wearing none keeps a record the
        // uninstall left, and any other registration forgets it.
        const lender = envelope ? (envelope as { _packageId?: unknown })._packageId : undefined;
        if (!overlaySlot) recordLentEnvelope(registry, type, rowName, member, LENT_ENVELOPE_TYPES.has(canonicalType)
            ? { host, type, canonicalType, name: rowName, member, data, options: { packageId: options.packageId, organizationId: options.organizationId }, lender: typeof lender === 'string' ? lender : undefined, registered } : undefined);
        await host.hydrateExpandedViewItems(type, data, options);
        return true;
    }

    /**
     * [#7736, #13407] Expand an aggregated `defineView` container that arrived
     * through the RUNTIME door into the same independent, fully-enriched
     * ViewItems the two SOURCE registrars produce — object binding, artifact-
     * protection merge and package provenance all applied, but nothing
     * REGISTERED. Returns `[]` (never throws) for a non-view type, a body that
     * is not a container, or a container with no derivable object binding —
     * exactly the "no expansion" outcomes the two callers below already
     * decide on independently.
     *
     * Pure and side-effect-free on purpose: it is shared by two callers with
     * DIFFERENT scope rules for what may be registered where —
     * {@link hydrateExpandedViewItems} (registry-mutating, org/environment-
     * gated) and `getMetaItems`' inline per-request expansion (registry-free,
     * ungated) — see the #13407 note on {@link hydrateExpandedViewItems} for
     * why the registry path could not simply be widened instead.
     *
     * ## Object-name derivation (#13407 fix)
     *
     * The container's OWN top-level `object` field — `ViewSchema.object`,
     * documented there as "how a stack-level `views: [...]` entry says which
     * object its views belong to; read by `getViewsByObject()` /
     * `GET /meta/view?object=`" — is the authorial, explicit signal and is
     * consulted FIRST. Before #13407 this walked only `list.data.object` →
     * `form.data.object` → the row's own name (mirroring `plugin.ts`) and
     * never read `container.object` at all, so a container that set the
     * top-level field but not `list.data.object` (or whose save `name` is not
     * the object it binds — the two are the same value only by convention)
     * expanded under the WRONG key or not at all. The three-deep fallback is
     * kept, unchanged, for every container written before this field was
     * consulted here.
     *
     * ## A container on ANOTHER package's object (#21334)
     *
     * The spec names every expanded view `<object>.<key>`: a bare `list` (one
     * that names no key) takes `<object>.default`, a `form` `<object>.form`,
     * and each named member its own key. For a container of the object's own
     * package those are that package's names, and it still expands there. For
     * a container saved under any other name, in another package or in none,
     * on an object a code package owns, they are the OTHER package's names:
     * ADR-0005 keys an overlay by its own name, and ADR-0126 rules out a silent
     * override, so a row named `x` may not replace an item named
     * `<object>.<key>`. Both callers set each expansion by name — the list's
     * inline pass over the merged items, the registry's bare key — so the
     * expansion used to replace the packaged view on the object door (and, on
     * an unscoped kernel, on the by-name read too), wearing the shadowed
     * artifact's `_packageId` and protection.
     *
     * So, on another package's object, every name the container expands
     * derives from its own name (triage's ruling, and the seat's answer that
     * extends it to the keyed members): the bare `list` is
     * `<object>.<container name>`, and every other member is
     * `<object>.<container name>.<key>` — the spec's own key rule and its
     * in-container de-duplication, run under the container's name (see
     * {@link expandUnderOwnName}). The qualified forms are the ones the spec
     * accepts for a ViewItem (`ViewItemNameSchema`); the flat container name on
     * an expanded item is refused there, so the list door would serve it
     * badged invalid. The view container contract (`view.zod.ts`, ADR-0017
     * §3.2) names the container after its object and states no arm for a name
     * another package owns, which is why the arm taken is the container's own
     * name rather than a refusal at save.
     *
     * Such a container adds views to the object; it never declares the
     * object's default, so none of its views carries `isDefault` — the
     * switcher's default stays the owning package's (the by-name override and
     * a user's own saved default are the routes that change it).
     *
     * ## …except a stored copy of a container its own package ships (#21980)
     *
     * The source loaders register a container a package ships under the
     * object's name, whichever package owns the object: every member is
     * `<object>.<key>`, registered for the shipping package
     * (`objectql`'s boot loop and `metadata`'s artifact loader, both through
     * `expandPackagedViewContainer`, which is the spec's `expandViewContainer`
     * less a default list the container did not declare). Those names are that package's,
     * already published, and an overlay is keyed by its own name (ADR-0005),
     * so the package's stored copy of that container overlays them: it
     * expands as the loaders expand the container, and each name lands in
     * the copying package's own slot, which the list and the by-name read
     * select per package ({@link servedViewExpansion}). Under its own name,
     * the copy overlaid none of them, so a form withdrawn in the copy stayed
     * open in the package's shipped form, at the anonymous doors too.
     *
     * The copy is the container the package ships under the copy's name,
     * bound to the same object ({@link copiesOwnShippedViewContainer}). Every
     * other container on another package's object keeps the own-name arm,
     * and a copy, like any container on another package's object, still
     * declares no default. No expansion writes a name another package
     * ships: the copy's names are its own package's, and the save door
     * refuses a member whose name only another package ships
     * ({@link viewContainerNameCollisionRefusal}).
     *
     * Every expanded item carries the container's OWN package and, where that
     * package ships an artifact of the same name, that artifact's envelope —
     * never the envelope of an artifact another package ships.
     */
    static expandRuntimeViewContainer(host: Pick<ProtocolHost, 'copiesOwnShippedViewContainer' | 'expandUnderOwnName' | 'isAnotherPackagesObject' | 'lookupArtifactItem' | 'runtimeViewContainerObject' | 'runtimeViewContainerPackage'>, type: string,
            data: unknown,
            options: {
                packageId?: string | null;
                /**
                 * [#21511] State each expansion's authorship the way
                 * {@link hydrateOverlayIntoRegistry} states its container's:
                 * {@link stateTenantAuthorship} first, then the item's own
                 * artifact envelope merged over it. Set only by the caller that
                 * REGISTERS the expansions ({@link hydrateExpandedViewItems}); the
                 * registry-free reads serve exactly what they served before.
                 */
                tenantAuthored?: boolean;
            },): Record<string, unknown>[] {
        if (pluralToSingular(type) !== 'view') return [];
        if (!isAggregatedViewContainer(data)) return [];
        const container = data as Record<string, any>;
        const viewObject = host.runtimeViewContainerObject(container);
        if (!viewObject) return [];
        const ownPackageId = host.runtimeViewContainerPackage(type, container, options);
        const crossPackage = host.isAnotherPackagesObject(viewObject, ownPackageId);
        // [#21980] A copy of its own package's shipped container takes the
        // loaders' names, not the own-name arm.
        const underOwnName = crossPackage
            && !host.copiesOwnShippedViewContainer(type, viewObject, container, ownPackageId);
        const expanded: ReadonlyArray<Record<string, unknown>> = underOwnName
            ? host.expandUnderOwnName(type, viewObject, container, ownPackageId)
            : (expandViewContainer(viewObject, container) as unknown as Record<string, unknown>[]);
        const out: Record<string, unknown>[] = [];
        for (const vi of expanded) {
            // Carry the container's package provenance onto each expanded item
            // so the package-disable filter and ADR-0048 artifact scoping judge
            // them by the same owner the container has.
            const item: Record<string, unknown> = { ...vi };
            // [#21334] Not the object's default: its owning package's is.
            if (crossPackage) delete item.isDefault;
            if (ownPackageId !== undefined) item._packageId = ownPackageId;
            // [#21334] Only the container's own package's artifact lends its
            // envelope; another package's artifact of this name is not this
            // item's to wear.
            const viArtifact = ownPackageId === undefined
                ? undefined
                : host.lookupArtifactItem(type, String(item.name), ownPackageId);
            const ownArtifact = (viArtifact as { _packageId?: unknown } | undefined)?._packageId === ownPackageId
                ? viArtifact
                : undefined;
            // [#21511] The marker goes on BEFORE the envelope, never after:
            // where the item's own artifact exists, its `_provenance` still
            // wins (ADR-0010 §3.3), as it does on the container.
            const authored = options.tenantAuthored ? stateTenantAuthorship(item) : item;
            out.push(mergeArtifactProtection(type, authored, ownArtifact) as Record<string, unknown>);
        }
        return out;
    }

    /**
     * [#21639, #21980] The view container `packageId` ships under `name`: the
     * registry's artifact read ({@link lookupArtifactItem}) in that package,
     * kept only when it is a container and that package's own, since the read
     * falls back to another package's artifact of the name. `undefined` for
     * no package, and where the package ships no container of the name.
     */
    static shippedViewContainerOf(host: Pick<ProtocolHost, 'lookupArtifactItem'>, type: string,
            name: unknown,
            packageId: string | undefined,): Record<string, unknown> | undefined {
        if (packageId === undefined || typeof name !== 'string' || name === '') return undefined;
        const shipped = host.lookupArtifactItem(type, name, packageId) as Record<string, unknown> | undefined;
        return isAggregatedViewContainer(shipped) && shipped?._packageId === packageId ? shipped : undefined;
    }

    /**
     * [#21334] The package a runtime view container row belongs to: the
     * package its row is bound to, else — for a package-less row that is the
     * name-keyed overlay of a packaged container (ADR-0005), such as a
     * tenant's overlay of a package's `<object>` container — the package of
     * the container it overlays, which is the slot the package-aware merge
     * seats it in. `undefined` for a package-less row that overlays nothing.
     *
     * [#21638] A container row is not the overlay of a view ITEM. A
     * package-less container row stored under the name of a view item a
     * package ships (`viewKind` set, {@link isShippedViewItem}) is not that
     * item's overlay — a container is not a view — so it belongs to no
     * package, and its expansion is placed as any package-less container's
     * is. The overlay of a shipped container keeps its package, as before. Read through the shipped item instead,
     * such a row was judged a container of the shipping package: on that
     * package's object its bare `list` took `<object>.default` and replaced
     * the packaged default on both doors, wearing the package's `_packageId`,
     * the override #21334's arm exists to rule out. The save door refuses the
     * shape now ({@link viewContainerNameCollisionRefusal}); a row stored
     * before that is read this way, with no re-save.
     */
    static runtimeViewContainerPackage(host: Pick<ProtocolHost, 'lookupArtifactItem'>, type: string,
            container: Record<string, any>,
            options: { packageId?: string | null },): string | undefined {
        for (const bound of [container._packageId, options.packageId]) {
            if (typeof bound === 'string' && bound !== '' && bound !== 'sys_metadata') return bound;
        }
        if (typeof container.name !== 'string' || container.name === '') return undefined;
        const overlaid = host.lookupArtifactItem(type, container.name) as { _packageId?: unknown } | undefined;
        if (isShippedViewItem(overlaid)) return undefined;
        const overlaidPackage = overlaid?._packageId;
        return typeof overlaidPackage === 'string' && overlaidPackage !== '' ? overlaidPackage : undefined;
    }

    /**
     * [#21334] True when a code package other than `ownPackageId` ships an
     * artifact named `name` — the one case where the bare list's own name is
     * not free to take.
     */
    static isShippedByAnotherPackage(host: Pick<ProtocolHost, 'lookupArtifactItem'>, type: string, name: string, ownPackageId: string | undefined): boolean {
        const shipped = (host.lookupArtifactItem(type, name) as { _packageId?: unknown } | undefined)?._packageId;
        return typeof shipped === 'string' && shipped !== '' && shipped !== ownPackageId;
    }

    /**
     * [#7736] Register an aggregated `defineView` container's expansion
     * ({@link expandRuntimeViewContainer}) into the SchemaRegistry — at the
     * one hydration choke point all three runtime callers already share.
     *
     * "Object has-many View" (ADR-0017 §2, §3.2) makes container ingestion
     * DUAL-READ: register the container under the bare `<object>` key for
     * back-compatible single-item reads, AND register every expanded ViewItem
     * under `<object>.<viewKey>`, because only the expanded items carry the
     * `viewKind` + `object` pair that every object-bound read path filters on
     * (`GET /meta/view?object=` in `rest-server.ts`, `getViewsByObject()` in
     * `metadata-manager.ts`). Both source registrars do exactly this — the
     * ObjectQL boot loop (`engine.ts`, `key === 'views'`) and the metadata
     * artifact/HMR loader (`plugin.ts`, `isAggregatedViewContainer`) — and the
     * runtime door did not, so a container authored against a writable runtime
     * package was stored, badged `_diagnostics.valid: true`, and then served by
     * nothing: `getMetaItems` DROPS containers from enumeration (the
     * canonical-shape filter below) on the stated assumption that "the
     * registrar expands it", and for a runtime-written row no registrar ever
     * had. Measured before the fix: the stored container expands cleanly to two
     * items that WOULD match the switcher, and both object-bound exits answered
     * zero.
     *
     * The canonical-shape filter in `getMetaItems` is deliberately left alone:
     * its invariant ("a container's expanded items are also present") is what
     * was false here, and this restores it rather than loosening the filter —
     * which would surface the legacy wrapper shape to every list consumer and
     * still show the switcher nothing, since a container carries no `viewKind`.
     *
     * ## [#13407] This function's OWN scope boundary — the reason it is not
     * ## the whole fix
     *
     * This is registry-MUTATING, and both its callers gate it off exactly
     * where {@link hydrateOverlayIntoRegistry}'s own comments say why:
     * write-through (`applyRegistryWriteThrough`) never calls it where the
     * registry does not take this kernel's stored rows
     * ({@link registryTakesStoredRows}: an environment kernel whose own store
     * was never hydrated into it — `assembleMetadataProtocol`'s own comment:
     * "per-project (cloud) kernels source metadata from the control plane";
     * [#23298] it read `this.environmentId !== undefined` until then), and
     * `hydrateOverlayIntoRegistry`
     * itself refuses ANY org-scoped row before ever reaching this function
     * ("[#6602] a per-org overlay is served on demand, never grafted into the
     * registry every org in this process shares") — REGARDLESS of
     * `environmentId`. Both gates are deliberate isolation boundaries (ADR-0005
     * per-org isolation; the registry is shared by every org/request a given
     * kernel serves) and #13407 does not touch either one.
     *
     * That is precisely why #7736's fix — this function, reached only through
     * the registry-hydration callers — never helped the card's own repro ("a
     * signed-in user with an ACTIVE ORG" on "a live multi-node EE deployment"):
     * an org-scoped write NEVER reaches this function, on ANY kernel, container
     * shape or object-derivation notwithstanding. #13407's actual fix is
     * `getMetaItems`' separate, registry-free call to
     * {@link expandRuntimeViewContainer} (below, in the overlay-merge section)
     * — safe for org/environment isolation because it operates only on rows
     * `getMetaItems` already read for THIS request's own scope, and never
     * writes them anywhere shared. This function keeps serving the case it
     * always did (env-wide rows on an unscoped/control-plane kernel — the ONLY
     * combination #7736's own pin ever exercised — and, at boot and since
     * #23298 on a save, on an environment kernel that hydrates its own store),
     * now with the corrected derivation chain.
     *
     * ## [#21511] An expansion inherits its container's authorship
     *
     * Every expansion registered here is derived from a stored row, so it is
     * tenant-authored exactly as its container is, and it carries the same
     * marker {@link hydrateOverlayIntoRegistry} stamps on the container
     * ({@link stateTenantAuthorship}, applied before the item's own artifact
     * envelope). Without it, an expansion of a package-bound container sat
     * under its bare name wearing that package's `_packageId` and no tenant
     * marker, so `SchemaRegistry.getArtifactItem`'s bare-key fallback took it
     * for a code artifact: on an unscoped kernel the by-name read reported
     * the expanded view `resettable` and the layers read reported it as its
     * own `code` layer (for a package-less container too, through the
     * runtime-only `getItem` arm), where `env_local`, which then registered
     * nothing on a save,
     * reported neither. With the marker both kernels give one answer.
     *
     * ## [#21980] Never under a name another package ships
     *
     * The registry keeps one bare slot per name, and `SchemaRegistry.getItem`
     * answers it before any package's own entry, whichever package the read
     * names. So an expansion registered there under a name another package
     * also ships answered THAT package's by-name read on an unscoped kernel:
     * `getMetaItem` naming the other package fell through to the registry and
     * served this container's view, while the list served the other package's
     * own item in its slot ({@link servedViewExpansion}). Such an expansion is
     * not registered. Every kernel's by-name read already answers it from its
     * stored row, ahead of the registry ({@link resolveRowlessExpandedView}),
     * for its own package and for a read that names none, and the list expands
     * the row itself. A name that only the container's own package ships, or
     * that no package ships, is registered as before. [#22057] The question is
     * {@link anotherPackageShips}, the one the container row's own
     * registration asks too.
     *
     * ## [#23149, #23198] The registration is the reconcile's
     *
     * This expands the row and hands the result to
     * {@link reconcileViewExpansions}, which registers it (skipping a name
     * another package ships, as above), records it against the row, and heals
     * every name the row registered before and does not expand to now. A
     * republish that dropped a member used to register the new set and retire
     * nothing, so the dropped member was served until a restart.
     */
    static async hydrateExpandedViewItems(host: Pick<ProtocolHost, 'expandRuntimeViewContainer' | 'reconcileViewExpansions'>, type: string,
            data: unknown,
            options: HydrationOptions,): Promise<void> {
        await host.reconcileViewExpansions(type, {
            container: String((data as { name?: unknown }).name),
            binding: boundPackageOf(options.packageId),
            // [#28673] The container under its column's binding
            // ({@link withRowBinding}), so no item it expands to is placed
            // in a package a stamp in its body names.
            expansion: host.expandRuntimeViewContainer(type, withRowBinding(data, options.packageId), { ...options, tenantAuthored: true }),
            ...(options.reboundFrom === undefined
                ? {}
                : { reboundFrom: { binding: boundPackageOf(options.reboundFrom.packageId) } }),
        }, options.organizationId);
    }

    /**
     * [#23198] THE reconcile of a view container's expansions: after any write
     * that changes a container's stored row (a publish, a republish, a reset, a
     * delete), the registry holds exactly the expansion set the stored row now
     * implies. Both sides call it: the registration
     * ({@link hydrateExpandedViewItems}, for every hydration of a row) and the
     * delete's heal ({@link restoreArtifactRegistryView}, whose set is
     * empty). No other code registers an expansion, reads the record, or
     * writes it (`protocol.view-expansion-reconcile-call-sites.test.ts`).
     *
     * In order:
     *
     * 1. Register each expanded view, unless another package ships its name
     *    ([#21980, #22057], {@link anotherPackageShips}). Such a name is never
     *    recorded, so no heal ever touches it.
     * 2. Replace the record of the rows the write addresses with the names
     *    registered in step 1. The old names come out of the record before any
     *    heal runs, so a write that lands meanwhile reconciles against the new
     *    set. A rebind (the undo of a move into a package, `moveIntoPackage`)
     *    addresses the row under both bindings: the record of the binding it
     *    left is removed, and its names count as the row's old names.
     * 3. Heal each old name the new set lacks through the delete's per-name
     *    walk ({@link restoreArtifactRegistryView}): a packaged view of that
     *    name is un-shadowed, a MetadataService baseline is re-registered, and
     *    a name no layer serves is retired.
     *
     * Every gate the walk carries applies here too. An organization-scoped
     * write registers nothing and heals nothing (#6602 / #6780: the bare
     * entries belong to the environment-wide row). Only a kernel whose registry
     * takes its stored rows ({@link registryTakesStoredRows}) re-registers a
     * baseline. A walk that stops on a degraded baseline read
     * retires nothing, and that name stays registered, unrecorded, until a
     * restart: there is no retry ([#23149]'s residual, now reached from a
     * republish as well as a reset).
     *
     * Views only, judged on the canonical type: no other type expands, and a
     * row of another type stored under a container's name must not heal the
     * container's expansions.
     */
    static async reconcileViewExpansions(this: Pick<ProtocolHost, 'anotherPackageShips' | 'engine' | 'restoreArtifactRegistryView' | 'shippingPackagesOf'>, type: string,
        write: ViewContainerWrite,
        /** The write's own scope: `null` for an env-wide row. [#6780] */
        organizationId: string | null,): Promise<void> {
        if (canonicalMetaType(type) !== 'view') return;
        if (organizationId !== null && organizationId !== undefined) return;
        const registry: any = (this.engine as any)?.registry;
        if (!registry || typeof registry !== 'object') return;

        // 1. The set the stored row implies now. A non-empty expansion comes
        // only from the hydrator, past its `registerItem` capability probe.
        const registered = new Set<string>();
        let shipping: ShippingPackages | undefined;
        for (const item of 'expansion' in write ? write.expansion : []) {
            shipping ??= this.shippingPackagesOf(type);
            if (this.anotherPackageShips(type, String(item.name), item._packageId, shipping)) continue;
            registry.registerItem(type, item, 'name' as any);
            registered.add(String(item.name));
        }

        // 2. The record: the addressed rows' old names out, the new set in.
        const record = ObjectStackProtocolImplementation.registeredViewExpansions;
        let containers = record.get(registry);
        if (containers === undefined) record.set(registry, (containers = new Map()));
        const rows = containers.get(write.container) ?? new Map<string, ReadonlySet<string>>();
        const previous = new Set<string>();
        if ('removed' in write) {
            for (const names of rows.values()) for (const name of names) previous.add(name);
            rows.clear();
        } else {
            const row = write.binding ?? '';
            for (const name of rows.get(row) ?? []) previous.add(name);
            // A rebind: what the row registered under the binding it left is
            // its own too, and that record row is gone with the binding.
            if (write.reboundFrom !== undefined) {
                const left = write.reboundFrom.binding ?? '';
                for (const name of rows.get(left) ?? []) previous.add(name);
                rows.delete(left);
            }
            if (registered.size > 0) rows.set(row, registered);
            else rows.delete(row);
        }
        if (rows.size > 0) containers.set(write.container, rows);
        else containers.delete(write.container);

        // 3. Heal what the rows registered before and do not now.
        for (const name of previous) {
            if (registered.has(name)) continue;
            // [#32366] No package: an expanded view's name is a global literal
            // (ADR-0150 bucket 1), which the metadata service reads by name.
            await this.restoreArtifactRegistryView(type, name, organizationId, null);
        }
    }

    /**
     * [#21980, #22057] True when a code package other than `own` ships an
     * artifact named `name`: some artifact in {@link shippedArtifactsOf}, the
     * one every package that can ship the name answers, has another
     * `_packageId`. With `own` undefined, any shipped artifact is another
     * package's.
     *
     * The registry's bare slot answers every package's read of the name, so
     * each VIEW registration under a bare name asks this first:
     * {@link hydrateExpandedViewItems} for an expansion,
     * {@link hydrateOverlayIntoRegistry} for a view row bound to a package,
     * and the delete's heal ({@link restoreArtifactRegistryView}) for a
     * package's view it would re-register. ⛔ Only views ask it among the
     * registrations: see the hydrator's header for why every other type does
     * not. [#37500] The uninstall heal ({@link recordLentEnvelope}) asks it
     * too, for a view and for a dashboard, report or email-template row bound
     * to the package that left, which the hydrator then declines (#29600).
     */
    static anotherPackageShips(host: Pick<ProtocolHost, 'shippedArtifactsOf'>, type: string, name: string, own: unknown, shipping?: ShippingPackages): boolean {
        return host.shippedArtifactsOf(type, name, shipping)
            .some((artifact) => (artifact as { _packageId?: unknown })._packageId !== own);
    }

    /**
     * [#4521] Write-through the SchemaRegistry after a mutation goes LIVE, so
     * a just-saved item is dispatchable — not merely listable.
     *
     * `resolveRouteActionDeclaration` (and every other runtime consumer that
     * reads `engine.registry` directly) treats the registry as the live view
     * of metadata. Before this method the write only wrote through it for
     * `object` ({@link applyObjectRegistryMutation} returns early otherwise);
     * every other overlay type arrived in the registry solely via the
     * READ-side hydration in `getMetaItems` / `loadMetaFromDb`. That made a
     * *read* the thing that repaired the registry: a `PUT /meta/action/x`
     * followed immediately by `POST /actions/<object>/x` answered the
     * ADR-0110 "has no declaration" 404, and the very next listing call made
     * the same POST succeed (#4432 F1, split out as #4521). Read-your-writes
     * between the meta list and the dispatch path was decided by whether
     * anyone had listed yet.
     *
     * The fix is at the producer, not the consumer: no retry, no sleep and no
     * tolerance was added at the dispatch site, and ADR-0110's 404 for a
     * genuinely absent declaration is untouched — an item nobody wrote still
     * has nothing in the registry to find.
     *
     * Call ONLY after the write has landed and is live:
     *  • `saveMetaItem` repo path — post-`put()`, `mode === 'publish'` only
     *    (drafts are a staging buffer and must never leak into the runtime);
     *  • `runPublishSideEffects` — the draft→active promotion;
     *  • `rollbackMetaItem` — the restored body is the live one.
     *
     * The non-object branch registers only where the registry takes this
     * kernel's stored rows ({@link registryTakesStoredRows}): a project-scoped
     * row must not be registered into a registry that unscoped (control-plane)
     * callers share. The write must not be more permissive about that than the
     * read is.
     *
     * [#23298] …nor less permissive than the BOOT read. The gate used to be
     * `environmentId === undefined`, so an environment kernel that hydrates its
     * own store ({@link loadMetaFromDb}) registered every stored body at boot
     * and none that a write made live after it: the registry, and the security
     * catalog that reads it first, kept the boot-time body until a rebuild, and
     * a narrowed permission set kept granting its wider one. The gate now asks
     * whose registry this is, not whether the kernel has an environment.
     *
     * [#6602] That reason was true of the ENVIRONMENT dimension and false
     * of the ORGANIZATION one: the gate above says nothing about
     * `organization_id`, so on an unscoped kernel a per-org overlay write
     * hydrated straight into the process-wide registry under the plain key —
     * the designed per-org overlay leaking out of its org. `organizationId`
     * is now part of this request and is handed to
     * {@link hydrateOverlayIntoRegistry}, which owns the row-scope verdict
     * for all three hydration paths. Callers pass the SAME organization they
     * wrote the row with (`null`: since ADR-0131 D6 every row is the
     * environment's), so the registry's view cannot disagree with the row's
     * scope.
     *
     * [#23198] Every caller awaits it: a republish of a view container heals
     * the members it dropped ({@link reconcileViewExpansions}) before the
     * write answers, so the reads that follow it serve the published set.
     * A move into a package that rolls back (`moveIntoPackage`) calls it for
     * each item the transaction touched, with `reboundFrom`, so the registry
     * serves the package-less address again.
     *
     * [#33851] What it answers: the registry's refusal of an object (the
     * object branch, #33005), and nothing else unless the caller asks
     * ({@link RegistryWriteThroughRequest.answerFaults}). A non-object branch
     * that throws logs the fault at `warn` and, for a caller that asked,
     * answers it in the same shape.
     */
    static async applyRegistryWriteThrough(host: Pick<ProtocolHost, 'applyObjectRegistryMutation' | 'engine' | 'hydrateOverlayIntoRegistry' | 'registerStoredObjectExtension' | 'registryTakesStoredRows'>, request: RegistryWriteThroughRequest): Promise<ObjectRegistryRefusal | undefined> {
        // [#8862] The `|| request.type === 'objects'` limb is GONE — this
        // branch admitted the plural that {@link applyObjectRegistryMutation}
        // then consumed. All four call sites of this method fold at their
        // producer (traced in
        // `protocol.object-registry-write-through-spelling.test.ts`), so the
        // limb was dead.
        //
        // ⚠️ What removal does and does NOT buy, stated precisely because the
        // obvious reading overstates it. A hypothetical fifth, UNFOLDED caller
        // passing `'objects'` no longer takes this branch — so it no longer
        // reaches `registerObject`, and the object is simply not registered:
        // `assertObjectRegistered` fails CLOSED, a loud recoverable error in
        // place of a silent one. That is the win.
        //
        // [#9111] The rest of this paragraph is now HISTORY, and is kept in the
        // past tense because it is what the next card was filed about. It used
        // to read: "It does NOT mean nothing is registered at all — on an
        // unscoped kernel the value falls through to
        // {@link hydrateOverlayIntoRegistry}, which registers under the RAW
        // type like every other overlay kind." That was true, and it was the
        // last unfolded seam of this family. It no longer holds: the hydrator
        // now ASSERTS its type is canonical (`REGISTRY_TYPE_NOT_CANONICAL`),
        // so an unfolded plural arriving here is refused at the mint door
        // rather than minting a shadow entry under the raw spelling.
        //
        // ⛔ That is still not a second line of defence, and must not be
        // written as one: folding at the producer stays the rule, and the
        // assert exists to make a producer that stops folding FAIL LOUDLY
        // instead of silently — not to repair its key.
        if (request.type === 'object') {
            // NOT org-gated, deliberately: no overlay of a packaged `object`
            // exists at any scope (`allowEnvironmentOverlay: false`, ADR-0005),
            // and its physical TABLE is env-wide, so the
            // registry entry backing it is env-wide too — `assertObjectRegistered`
            // fails CLOSED on a missing entry, and refusing to register here
            // would make a runtime-created object unreachable for data CRUD
            // rather than merely un-listed. This branch has never carried the
            // kernel-scope gate below either, for the same reason.
            // [#33005] The refusal, when the registry refused the object, is
            // this method's answer; every other branch answers `undefined`.
            return host.applyObjectRegistryMutation(request);
        }
        // [#28574] An `object_extension` row is its package's `'extend'`
        // contributor of the object it names: not org-gated and not
        // kernel-scope-gated, for the `object` branch's own reason — it adds
        // columns to an env-wide table and fields to every read of it. Best-effort
        // like every branch here: the row is already persisted.
        // [#39536] …and its twin, a `picklist_extension` row: its package's
        // contribution to an env-wide list, served on every field bound to it.
        // [ADR-0168 D3.2] …and `position_extension`: an env-wide adjustment of
        // an app's position, read by every authorization resolution.
        // [ADR-0168 D3.3] …and `permission_extension`: an env-wide adjustment
        // of an app's permission set, composed at every catalog read.
        if (request.type === OBJECT_EXTENSION_TYPE || request.type === PICKLIST_EXTENSION_TYPE || request.type === POSITION_EXTENSION_TYPE
            || request.type === PERMISSION_EXTENSION_TYPE) {
            try {
                if (request.type === PERMISSION_EXTENSION_TYPE) {
                    registerStoredPermissionExtension(
                        (host.engine as { registry?: PermissionExtensionRegistry } | undefined)?.registry,
                        request.item, request.packageId, request.name,
                    );
                } else if (request.type === POSITION_EXTENSION_TYPE) {
                    registerStoredPositionExtension(
                        (host.engine as { registry?: PositionExtensionRegistry } | undefined)?.registry,
                        request.item, request.packageId, request.name,
                    );
                } else if (request.type === PICKLIST_EXTENSION_TYPE) {
                    registerStoredPicklistExtension(
                        (host.engine as { registry?: PicklistExtensionRegistry } | undefined)?.registry,
                        request.item, request.packageId,
                    );
                } else {
                    // [#39401] A write-through follows a write: strict, so a
                    // restore (rollback, revert) of a body the current schema
                    // refuses is not served silently. Only the stored-row
                    // syncs read a refused row leniently.
                    host.registerStoredObjectExtension(request.item, request.packageId, 'write');
                }
            } catch (err: any) {
                console.warn(
                    `[Protocol] registry write-through failed for ${request.type}/${request.name}: ${err?.message ?? err}${accessKeyServingSuffix(err)}`,
                );
                // [#33851] …and answered, to a caller that asked.
                if (request.answerFaults === true) return { error: err };
            }
            return undefined;
        }
        // [#23298] Whose registry this is — never `environmentId` alone.
        if (!host.registryTakesStoredRows()) return undefined;
        try {
            await host.hydrateOverlayIntoRegistry(request.type, request.item, {
                packageId: request.packageId ?? undefined,
                organizationId: request.organizationId,
                ...(request.reboundFrom === undefined ? {} : { reboundFrom: request.reboundFrom }),
            });
        } catch (err: any) {
            // Best-effort, exactly like the object branch: the row is already
            // persisted, so a registry hiccup must not fail the write that
            // succeeded. It degrades to the pre-#4521 behaviour (the next
            // listing hydrates it), never to a lost write.
            console.warn(
                `[Protocol] registry write-through failed for ${request.type}/${request.name}: ${err?.message ?? err}`,
            );
            // [#33851] …and answered, to a caller that asked: the write is
            // still not failed here, the caller decides what the fault means
            // for its own answer.
            if (request.answerFaults === true) return { error: err };
        }
        return undefined;
    }

    /**
     * Heal the in-memory registry after a metadata reset (overlay-row
     * delete). Walks the layers UNDER the deleted overlay, in order, and
     * stops at the first one that can serve the name:
     *
     *  1. Drop the plain-key runtime shadow so the packaged artifact
     *     (registered under `<packageId>:<name>`) becomes the visible
     *     value again. The shadow is written by the overlay-hydration
     *     paths (`getMetaItems` / `loadMetaFromDb`) and — pre-fix —
     *     survived the reset until restart, leaving stale overlay
     *     content (and a stripped `_lock` envelope) in every
     *     registry-direct read (ADR-0010 §3.3).
     *  2. When no composite-key artifact exists, fall back to the
     *     MetadataService baseline (FilesystemLoader-sourced types) and
     *     re-register it, preserving the historical refresh behaviour
     *     for items the SchemaRegistry never held as artifacts.
     *     [#23645] A tenant-authored object body is no baseline: on a kernel
     *     with no `environmentId` the service holds a copy of every object
     *     hydrated at boot, which is the deleted row itself. The read
     *     answers it as a miss ({@link readItemFromMetadataService}), so the
     *     walk reaches step 3 for a runtime object, as for one saved in the
     *     same process.
     *     [#22057] Tier 1 also declines when there is no plain-key entry,
     *     which is what a VIEW row bound to one package leaves under a name
     *     another package ships ({@link hydrateOverlayIntoRegistry}). So a
     *     view baseline bound to one package, under a name another package
     *     ships, is not re-registered here: under the bare name it would
     *     answer every package's read of the name. The walk stops there, as
     *     for any baseline found. ⛔ View only, as at the hydration: every
     *     other type re-registers as before. [#29600] The hydration's
     *     borrowed-envelope rule has no twin here: this limb registers the
     *     baseline's own body and grafts no artifact envelope onto it.
     *     [#42793] Nor is a baseline of any type registered while a packaged
     *     artifact of the item stands in the registry: with no plain-key entry
     *     there was no shadow, and the artifact already serves the name. Such
     *     a row is one the hydrator declined (a `.custom` pair's override of
     *     a dashboard, page, report, email template, …, {@link
     *     declinesBorrowedEnvelope}), so its removal takes nothing out of the
     *     registry and puts nothing in ({@link packagedArtifactStands}).
     *  3. [#5079] When NEITHER layer has anything, the deleted row was the
     *     whole item — so the plain-key entry is retired too
     *     ({@link SchemaRegistry.removeOverlayEntry}).
     *
     * ## Why step 3 exists (#5079, the #4432 residual)
     *
     * Step 1 declines for a runtime-CREATED item: `removeRuntimeShadow` only
     * un-shadows a packaged artifact, and there is none. Step 2 then found
     * nothing either — and the method returned, leaving the plain-key entry
     * that #4521's write-through had put there. Nothing else ever removed it,
     * so for the life of the process `GET /meta/<type>` kept enumerating a
     * deleted item, `GET /meta/<type>/<name>` kept serving its body, and the
     * ADR-0110 D3 declaration gate kept resolving it — while the row was gone
     * from `sys_metadata` and the handler registry had already dropped it.
     * The measured symptom: after `DELETE /meta/action/x`, `POST
     * /actions/<obj>/x` 404s with the *handler-miss* wording ("not found")
     * instead of ADR-0110's "has no declaration", because the declaration was
     * still resolvable from this stale entry. The delete's own receipt already
     * tells the truth here — #5927 splits it into "reset to artifact default"
     * (artifact-backed) vs "it no longer exists" (runtime-only); step 3 is the
     * registry making the same distinction the receipt makes.
     *
     * ## Why the layer-2 read is now diagnosed, and runs on every kernel
     *
     * [#5840] left this read on plain `get` because it "decides nothing" —
     * true then, false now: its `undefined` is what licenses step 3 to retire
     * an entry. So it goes through {@link readItemFromMetadataService}, which
     * carries the ADR-0110 D3 verdict, and a DEGRADED read stops the walk
     * without retiring anything. Retiring on an outage would answer "this
     * item exists in no layer" from a read that never reached one — the exact
     * miss-vs-outage confusion #5532/#5840 closed on the sibling paths. The
     * same helper also folds in the singular/plural retry, so a baseline
     * stored under the twin spelling is found rather than retired.
     *
     * RE-REGISTRATION runs only where the registry takes this kernel's stored
     * rows ({@link registryTakesStoredRows}) — the kernels the write-through
     * registers on. Only the READ is unconditional, because a project kernel
     * needs the same evidence before retiring an entry. [#23298] It used to be
     * control-plane-only (`environmentId === undefined`), the gate the
     * write-through had: once a save on an environment kernel that hydrates its
     * own store registers its body, a reset that found a baseline and did not
     * re-register it would leave the deleted body in the registry.
     *
     * ## Why `organizationId` is a REQUIRED parameter (#6780)
     *
     * Every tier above is `(type, name)`-addressed: `removeRuntimeShadow`
     * drops the PLAIN key, the layer-2 re-register writes the PLAIN key, and
     * `removeOverlayEntry` retires the PLAIN key. There is exactly one
     * plain-key entry per (type, name) in a process, and per ADR-0005 it
     * belongs to the ENV-WIDE row — an org-scoped overlay never enters the
     * registry at all (the rule {@link hydrateOverlayIntoRegistry} owns since
     * #6602). So a heal run on behalf of an ORG-scoped delete cannot address
     * anything of its own: it can only un-shadow or retire the entry every
     * other org and the control plane read.
     *
     * Measured on `origin/main` before this gate existed: env-wide
     * `view/shared_grid` in the registry → org A saves its own overlay (the
     * entry correctly stays `Env grid`, #6602 holding) → org A DELETEs ITS
     * OWN overlay → `registry.getItem('view','shared_grid')` is `undefined`
     * while the env-wide row still sits in `sys_metadata`. While the entry is
     * gone, direct registry readers answer as if the item does not exist
     * (ADR-0110 D3's declaration gate, `resolveRouteActionDeclaration`,
     * fail-closed `assertObjectRegistered` → 404) — one tenant's "reset my
     * customization" degrading every other tenant's runtime on the unscoped
     * kernels #5086 measured the flagship showcase booting with.
     *
     * The verdict lives HERE rather than at the call sites for the reason
     * {@link hydrateOverlayIntoRegistry} states on the register side (#6602 /
     * PR #6779): this is the ONE choke point all four heal callers already
     * route through, and a REQUIRED (never optional) `organizationId` makes a
     * fifth caller answer the question at compile time. An optional parameter
     * would default an omission to "env-wide" and reinstate the exact hole.
     *
     * REGISTER WIDE, RETIRE NARROW — the asymmetry is deliberate. The
     * write-through's `object` branch is NOT org-gated ({@link
     * applyRegistryWriteThrough}), and that carve-out does not transfer to
     * removal: it is argued from `assertObjectRegistered` failing CLOSED, so
     * a surplus entry degrades to "listable but rowless" and the next reload
     * heals it, while a wrongly retired entry 404s data CRUD for every tenant.
     * The two costs are not symmetric, so the two gates are not either.
     *
     * The KERNEL-scope gate stays where it was: it guards re-registration
     * only, because whose registry this is ({@link registryTakesStoredRows})
     * is a fact about the kernel this protocol instance serves, not about the
     * row in hand.
     *
     * ## [#23149] A view container's expansions are healed too
     *
     * A view container row registers more than its plain key: every view it
     * expands to is registered under its own name `<object>.<viewKey>`
     * ({@link hydrateExpandedViewItems}). The tiers above healed the container's
     * plain key alone, so after a reset of a packaged view container that
     * answered `reset: true`, the list doors kept serving the overlay's
     * expanded views until a restart. Measured on a real `SchemaRegistry`: the
     * packaged expansions sit under `<packageId>:<object>.<viewKey>`, untouched
     * by the publish, and the overlay's under the bare names, where the reset
     * left them.
     *
     * So each name the container's rows registered is healed by this same
     * walk, as a `(type, name)` of its own: a packaged view of that name is
     * un-shadowed, a baseline is re-registered, and a name no layer serves is
     * retired. Each name inherits every gate above: an organization-scoped
     * heal touches none of them, and only a control-plane kernel
     * re-registers. A name the hydration skipped because another package
     * ships it was never recorded, so it is never touched.
     *
     * [#23198] The heal does this through {@link reconcileViewExpansions},
     * the one function a republish reconciles through too, with the empty set
     * a removed row implies. The names leave the record before the walk, so
     * each registration is healed once. A walk that stops on a degraded
     * baseline read leaves that name registered until a restart.
     *
     * ## [#32366, ADR-0150 D3/D5] The baseline is read for the removed row's package
     *
     * Tier 2's MetadataService read names the package of the row the caller
     * removed (`packageId`), the way the other code-layer reads name the
     * package they serve (`readCodeLayerForCarryForward`, the by-name reads).
     * A type the service stores per `(package, name)` refuses a read naming no
     * package of a name two packages hold (before #32244 that read picked the
     * package written last), so read bare, a reset of package P's row on such
     * a name restored nothing, and said nothing. Read for P, it restores P's
     * baseline, never another package's.
     *
     * A row bound to a package that holds no item of the name (an App's pair
     * row, the declared override of a holder's item, ADR-0146) restores what a
     * read naming no package answers, as before: the one holder's baseline.
     * On a name two packages hold, the BASE the pair overrides, named by the
     * pair relation and never guessed ({@link readHealBaseline}).
     *
     * REQUIRED, never optional, for the reason `organizationId` is: an omitted
     * package would read bare. A caller with no package to name says why at
     * its call site: it passes `null` when the removed row was package-less
     * (the environment's own item, which D3 reads bare) or the name is a
     * global literal (a `view`, ADR-0150 bucket 1), and
     * {@link HEAL_BINDING_UNKNOWN} when it never learns the binding (a peer
     * converging on a cluster signal that names no package: one from a
     * replica that predates the signal's `packageId`, #32451). Both read with
     * no package; only `null` retires on a refusal, as a known binding does
     * (below), and {@link HEAL_BINDING_UNKNOWN} never. A peer whose
     * signal names the package passes that package, as the writer did.
     *
     * Best-effort: a failure must never block the delete that already
     * succeeded; the next full reload fixes the registry anyway. Never silent:
     * what stops the walk is logged once, at `error` (the stored rows and the
     * registry then disagree), with what the registry may keep serving and the
     * fix ({@link registryHealStoppedMessage}). A package-scoped refusal of the
     * baseline read is named as one, with the holders it lists. For a
     * package-less row that refusal also retires the removed row's bare-slot
     * entry and registers no baseline (seat ruling 6812637203 Q2): the next read
     * naming no package answers the store's refusal, naming every holder. So it
     * does for a row bound to a non-holder of the name whose pair relation names
     * zero or several bases (epic ruling 6818436831, #32620).
     *
     * [#33851] What it answers: the walk's stop ({@link RegistryHealStop}),
     * when a throw stopped it (the logged stop above) or the registry refused or
     * faulted on a row still stored (the step that registers it again);
     * otherwise `undefined`, a designed outcome included (a refused baseline
     * read that retires the entry, a degraded read that keeps it). Only
     * `revertCommit` reads it, and reports the item in `failed[]`; every other
     * caller ignores it, so a delete, a publish undo and a peer's convergence
     * answer what they answered before.
     */
    static async restoreArtifactRegistryView(host: Pick<ProtocolHost, 'anotherPackageShips' | 'applyRegistryWriteThrough' | 'convertStoredItem' | 'engine' | 'findEnvironmentRows' | 'isArtifactBacked' | 'isUnservedSealedOverlay' | 'lookupArtifactItem' | 'readItemFromMetadataService' | 'reconcileViewExpansions' | 'registryTakesStoredRows' | 'resyncStoredObjectExtensions' | 'rethrowUnlessMetadataStoreUnprovisioned'>, type: string,
            name: string,
            /** The DELETE's own scope — `null` for an env-wide row. [#6780] */
            organizationId: string | null,
            /**
             * [#32366] The package the removed row was bound to, which tier 2's
             * baseline read names; `null` for a row known to be package-less;
             * {@link HEAL_BINDING_UNKNOWN} where the caller does not know the
             * binding (a peer on the cluster signal), read with no package but
             * never retired on a refusal (see the header).
             */
            packageId: HealPackageBinding,
            /**
             * [#22877] The bundle member whose row was removed, as the door's
             * selector named it; omitted, the canonical member. For a type whose
             * identity is a pair every tier below addresses that member alone:
             * its shadow, its baseline and its overlay entry. The other members'
             * rows are still stored and served, so their registry entries stay.
             * No effect for a type with no members.
             */
            member?: string,): Promise<RegistryHealStop | undefined> {
        // [#6780] ADR-0005 — the plain-key entry belongs to the env-wide row,
        // so only an env-wide removal may heal (or retire) it.
        if (organizationId !== null && organizationId !== undefined) return;
        // [#37500] The removed row's uninstall-heal records go with it: what
        // remains is laid in below from the store (record 7638356194, S7).
        // Only the member the removal addresses, the canonical one when none
        // is named, as the walk below reads it (record 7640265747, S8).
        forgetLentEnvelope((host.engine as { registry?: unknown } | undefined)?.registry, canonicalMetaType(type), name, bundleMemberDiscriminator(type, member));
        // [#40496] So does the package-less row's holder-set heal record
        // (registered or declined): a removal or rebind of that row, or one
        // whose binding is unknown (a peer's convergence), leaves the heal
        // nothing to lay back on a later install, enable, disable or
        // uninstall; what remains is laid in below from the store, as a
        // restart would. A removal bound to a package leaves the record.
        if (packageId === null || packageId === HEAL_BINDING_UNKNOWN) {
            const registry = (host.engine as { registry?: LeftoverDocRegistry } | undefined)?.registry;
            if (registry) recordPackagelessDocRow(registry, canonicalMetaType(type), name, undefined);
        }
        // [#23149, #23198] The view container's expansions, through the one
        // reconcile, with the empty set a removed row implies; it heals each
        // by this same walk. See the header. Ahead of the container's own
        // walk, which returns early from three of its tiers.
        await host.reconcileViewExpansions(type, { container: name, removed: 'every-row' }, organizationId);
        // [#28574] An `object_extension` has no shadow, baseline or overlay
        // entry to heal: its rows are `'extend'` contributors. The stored rows
        // that remain say which stay. See {@link resyncStoredObjectExtensions}.
        if (pluralToSingular(type) === OBJECT_EXTENSION_TYPE) {
            await host.resyncStoredObjectExtensions(name);
            return;
        }
        // [#39536] Nor has its twin: a `picklist_extension` row is its
        // package's contribution to the list, and the rows that remain say
        // which stay.
        if (pluralToSingular(type) === PICKLIST_EXTENSION_TYPE) {
            try {
                await resyncStoredPicklistExtensions(
                    (host.engine as { registry?: PicklistExtensionRegistry } | undefined)?.registry, name, {
                        activeRows: () => host.findEnvironmentRows('sys_metadata', {
                            where: { type: PICKLIST_EXTENSION_TYPE, name, state: 'active' },
                            context: { isSystem: true },
                        }),
                        bodyOf: (row) => host.convertStoredItem(PICKLIST_EXTENSION_TYPE, storedRowDocument(row)),
                    },
                );
            } catch (error) {
                host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            }
            return;
        }
        // [ADR-0168 D3.2] Nor has `position_extension`: its rows are items of
        // their writing packages, and the rows that remain say which stay.
        if (pluralToSingular(type) === POSITION_EXTENSION_TYPE) {
            try {
                await resyncStoredPositionExtensions(
                    (host.engine as { registry?: PositionExtensionRegistry } | undefined)?.registry, name, {
                        activeRows: () => host.findEnvironmentRows('sys_metadata', {
                            where: { type: POSITION_EXTENSION_TYPE, name, state: 'active' },
                            context: { isSystem: true },
                        }),
                        bodyOf: (row) => host.convertStoredItem(POSITION_EXTENSION_TYPE, storedRowDocument(row)),
                    },
                );
            } catch (error) {
                host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            }
            return;
        }
        // [ADR-0168 D3.3] Nor has `permission_extension`, for the same reason.
        if (pluralToSingular(type) === PERMISSION_EXTENSION_TYPE) {
            try {
                await resyncStoredPermissionExtensions(
                    (host.engine as { registry?: PermissionExtensionRegistry } | undefined)?.registry, name, {
                        activeRows: () => host.findEnvironmentRows('sys_metadata', {
                            where: { type: PERMISSION_EXTENSION_TYPE, name, state: 'active' },
                            context: { isSystem: true },
                        }),
                        bodyOf: (row) => host.convertStoredItem(PERMISSION_EXTENSION_TYPE, storedRowDocument(row)),
                    },
                );
            } catch (error) {
                host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            }
            return;
        }
        try {
            const registry: any = host.engine.registry;
            const singular = pluralToSingular(type);
            // The member's discriminator value (the canonical one when none was
            // named), or `undefined` for a type with no members — whose registry
            // calls below are then exactly the calls they always were.
            const memberKey = bundleMemberDiscriminator(singular, member);

            // ── [ADR-0029 D9.7] THE OBJECT HALF'S LAYER SUBTRACTION ──
            //
            // Runs AHEAD of the tier walk, not inside tier 3, and the reason is
            // the same asymmetry #6808 was filed for — one layer down. Tier 1
            // (`removeRuntimeShadow`) returns as soon as it heals the generic
            // `metadata` map, so an object whose plain-key shadow it can heal
            // would never reach a tier-3 limb, and its overlay LAYER would stay
            // registered in `objectContributors` — the deleted customization
            // still being served by `getObject`, which is what the data plane
            // dispatches on.
            //
            // Unconditionally correct for `object`, which is why it needs no
            // tier: the row is gone, so its layer goes with it, and whatever
            // was underneath — a packaged owner, or nothing — is what should be
            // served next. When a packaged owner IS underneath, this is the
            // whole restoration: it is already there, at its own priority, in
            // its own namespace, with its own definition, so nothing has to be
            // reconstructed from values that no longer exist (#6853's measured
            // wall).
            if (singular === 'object' && typeof registry.removeObjectOverlay === 'function') {
                registry.removeObjectOverlay(name);
            }

            // [#33127, ADR-0150 D4] A removed row bound to a package sat in that
            // package's overlay slot (`SchemaRegistry#removePackageOverlaySlots`,
            // the types {@link takesPackageOverlaySlot} names): that slot is
            // retired, and tier 1 does not touch the bare slot, which holds the
            // package-less row, still stored. The walk then stops where tier 1
            // stops, where a packaged artifact of the name is served.
            const removedBinding = packageId === HEAL_BINDING_UNKNOWN ? undefined : boundPackageOf(packageId);
            const slotRetired = removedBinding !== undefined && typeof registry.removePackageOverlaySlots === 'function'
                && registry.removePackageOverlaySlots(singular, name, memberKey, (id: string) => id === removedBinding).length > 0;
            let healed = slotRetired && host.isArtifactBacked(singular, name);
            if (!slotRetired && typeof registry.removeRuntimeShadow === 'function') {
                healed = registry.removeRuntimeShadow(singular, name, memberKey);
                if (type !== singular) {
                    healed = registry.removeRuntimeShadow(type, name, memberKey) || healed;
                }
            }

            // ── [#23297, ADR-0048] A ROW OF THE ITEM IS STILL STORED ──
            //
            // The tiers below conclude what is served next from the layers
            // UNDER the deleted row (a packaged artifact, a MetadataService
            // baseline, or nothing) and on "nothing" retire the entry. That
            // presumed the deleted row was the item's only row. A delete names
            // its package (#23165), so an item two packages hold keeps the
            // other package's row stored and served by the item read and the
            // list, while tier 3 retired the registry entry: the
            // registry-backed doors (`getObject`, which data CRUD dispatches
            // on, and the registry lookups) answered "not registered" until
            // the next boot or save. Measured on a booted showcase: after
            // `DELETE /api/v1/meta/object/x?package=P` with Q's row remaining,
            // `GET /api/v1/meta/object/x` served Q's row and
            // `GET /api/v1/data/x` answered 404 `OBJECT_NOT_FOUND`.
            //
            // So the store is asked first. A row still stored at the address
            // (the environment's active rows, the canonical type, this member,
            // every package) is what is served next: it is registered again
            // the way a write makes a row live ({@link applyRegistryWriteThrough}),
            // in the order the boot hydration ({@link loadMetaFromDb}) reads
            // and with its sealed-object skip, and nothing is retired. Tier 1
            // above has already lifted the deleted row's shadow off a packaged
            // artifact, so a remaining row the hydration declines (#22057)
            // leaves the artifact served, as a boot does.
            //
            // An `object` has ONE owner per name in the registry (ADR-0029
            // D3): a second package's runtime-authored row never registered
            // (its write-through was refused at save), so the owner can be the
            // deleted row's package. That owner is unregistered first, only
            // for a name no code package ships (the tier-3 limb's own guard),
            // so the remaining row can take the name. An extender keeps it
            // registered, said as tier 3 says it.
            //
            // An outage is not an absence: a failed read stops the walk with
            // nothing retired, as a degraded baseline read does below. An
            // unprovisioned store holds no row.
            // The canonical key the repository stores rows under, and the one
            // the write-through registers under (#8862, #9111).
            const canonical = canonicalMetaType(type);
            let storedRows: Array<Record<string, unknown>> | null | undefined;
            try {
                // [#21911] The explicit system opt-in — see findServedOverlayRow.
                storedRows = await host.findEnvironmentRows('sys_metadata', {
                    where: { type: canonical, name, state: 'active', ...overlayMemberWhere(canonical, member) },
                    context: { isSystem: true },
                });
            } catch (error) {
                host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            }
            const remainingRows = canonical === 'object' && host.isUnservedSealedOverlay(canonical, name)
                ? []
                : storedRows ?? [];
            // [#33127] A caller that does not know the removed row's binding (a
            // peer on a signal naming no package): every package overlay slot
            // whose package no remaining row is bound to is the removed row's.
            if (packageId === HEAL_BINDING_UNKNOWN && storedRows != null && typeof registry.removePackageOverlaySlots === 'function') {
                const bindings = new Set(remainingRows.map((row) => boundPackageOf(row.package_id)));
                registry.removePackageOverlaySlots(singular, name, memberKey, (id: string) => !bindings.has(id));
            }
            if (remainingRows.length > 0) {
                // [#33904, ADR-0150 D4] A removed PACKAGE-LESS row (the
                // environment's own action, which the delete naming no package
                // removes) beside rows that are all bound to packages: those
                // rows take their packages' overlay slots, so the bare slot's
                // entry is the removed row's, and it is retired here. Kept, it
                // went on standing as the environment's item, and the read
                // naming no package refused naming it beside the package.
                if (packageId === null && !slotRetired && remainingRows.every((row) => boundPackageOf(row.package_id) !== undefined)
                    && typeof registry.removeOverlayEntry === 'function') {
                    registry.removeOverlayEntry(singular, name, memberKey);
                    if (type !== singular) registry.removeOverlayEntry(type, name, memberKey);
                }
                if (canonical === 'object' && !host.isArtifactBacked(canonical, name)) {
                    const bindings = new Set(remainingRows.map((row) => boundPackageOf(row.package_id) ?? 'sys_metadata'));
                    const owner = typeof registry.getObjectOwner === 'function' ? registry.getObjectOwner(name) : undefined;
                    if (owner && !bindings.has(owner.packageId) && typeof registry.unregisterObject === 'function') {
                        try {
                            registry.unregisterObject(name);
                        } catch (err: any) {
                            console.warn(
                                `[Protocol] object '${name}' was deleted from sys_metadata but stays registered: `
                                + `${err?.message ?? err}`,
                            );
                            return;
                        }
                    }
                }
                // [#33851] A remaining row the registry does not take is the
                // heal's stop too: the first refusal or fault is answered, after
                // every row has been tried.
                let refused: RegistryHealStop | undefined;
                for (const row of remainingRows) {
                    const item = host.convertStoredItem(String(row.type ?? canonical), storedRowDocument(row));
                    // The stored seam yields no item of this row (ADR-0160 D7: a stored action
                    // row of the retired type): nothing is registered or served for it.
                    if (item === undefined) continue;
                    const refusal = await host.applyRegistryWriteThrough({
                        type: canonical,
                        name,
                        item,
                        packageId: boundPackageOf(row.package_id) ?? null,
                        organizationId: null,
                        answerFaults: true,
                    });
                    refused ??= refusal;
                }
                return refused;
            }
            if (healed) return;

            // [#32366] Read for the removed row's package, or for the base a
            // pair row overrides — see the header and {@link readHealBaseline}.
            let baseline: ServiceRead;
            try {
                baseline = await readHealBaseline(host, type, name, packageId === HEAL_BINDING_UNKNOWN ? undefined : boundPackageOf(packageId));
            } catch (error) {
                // [#32366, seat ruling 6812637203 Q2] A PACKAGE-LESS row's heal
                // whose bare baseline read is refused (two or more packages hold
                // the name): the removed row's entry leaves the bare slot and no
                // baseline is registered. A read naming no package then answers
                // the store's refusal, which names every holder, instead of the
                // removed row's body. `removeOverlayEntry` keeps refusing a
                // packaged artifact, as on tier 3.
                // [#32620, epic ruling 6818436831] …and so does a row bound to a
                // NON-HOLDER (a package holding no item of the name, ADR-0146),
                // where the pair relation names zero or several bases: the only
                // refusal {@link readHealBaseline} lets through for a bound row.
                // Its entry sits in the bare slot for a type with no package
                // overlay slot (`flow`; a `permission` until it took its own), where it kept serving the
                // deleted body to the non-holder's read and stood as a refused
                // holder read's candidate. Retiring it picks nobody and restores
                // each holder's exact address (entry kept → retired).
                // A caller that does not know the binding
                // ({@link HEAL_BINDING_UNKNOWN}, a peer on a cluster signal
                // naming no package) keeps the logged stop: it cannot tell
                // whose entry the bare slot holds.
                if (packageId === HEAL_BINDING_UNKNOWN || packageScopedRefusalOf(error) === undefined) throw error;
                // What the verb answers is what the line says: an empty slot, or
                // a packaged artifact the verb refuses, retires nothing. A bound
                // row's own package slot, retired above, is said too.
                let retired = false;
                if (typeof registry.removeOverlayEntry === 'function') {
                    retired = registry.removeOverlayEntry(singular, name, memberKey) === true;
                    if (type !== singular) retired = registry.removeOverlayEntry(type, name, memberKey) === true || retired;
                }
                console.error(registryHealStoppedMessage(type, name, error, retired ? 'retired' : slotRetired ? 'slot-retired' : 'none-retired'));
                return;
            }
            // [#22877] A baseline of ANOTHER member is no baseline of this one:
            // the service keys a type's items by name alone, so it can hold a
            // bundle's other member under the name.
            const baselineServesMember = memberKey === undefined
                || itemDiscriminator(singular, baseline.data) === memberKey;
            if (baseline.data !== undefined && baseline.data !== null && baselineServesMember) {
                // [#23298] The write-through's own kernel-scope gate.
                if (host.registryTakesStoredRows()) {
                    // [#22057] See tier 2 in the header. ⛔ View only.
                    const bound = canonicalMetaType(type) === 'view'
                        ? boundPackageOf((baseline.data as { _packageId?: unknown })._packageId)
                        : undefined;
                    // [#42793] …and never beside a packaged artifact of the
                    // item ({@link packagedArtifactStands}).
                    if ((bound === undefined || !host.anotherPackageShips(type, name, bound)) && !packagedArtifactStands(host, singular, name, memberKey)) {
                        host.engine.registry.registerItem(type, baseline.data, 'name');
                    }
                }
                return;
            }
            // ADR-0110 D3 — an outage is not an absence. Leave the entry: it
            // is stale, which is exactly where this method already was, and a
            // later delete or reload heals it.
            if (baseline.degraded) return;

            // [#5079] No artifact, no baseline: the row WAS the item.
            if (typeof registry.removeOverlayEntry === 'function') {
                registry.removeOverlayEntry(singular, name, memberKey);
                if (type !== singular) registry.removeOverlayEntry(type, name, memberKey);
            }
            // [#6808] …and an `object` lives in a SECOND place, so tier 3 has a
            // second limb. `applyObjectRegistryMutation` writes both halves on
            // the way in — `registerItem` into the generic `metadata` map, and
            // `registerObject` into `objectContributors` — while every verb
            // this walk used above (`removeRuntimeShadow`, `registerItem`,
            // `removeOverlayEntry`) addresses only the first. So the walk
            // retired the listing copy and left the DISPATCH copy: measured
            // over the real `SysMetadataRepository`, after the delete
            // `metadata['object']` was empty while `registry.getObject(name)`
            // — and `getItem('object', name)`, which special-cases back to it —
            // still served the object, keeping the deleted row's schema
            // readable and WRITABLE for the life of the process.
            //
            // Same tier as `removeOverlayEntry`, and only that tier: tiers 1
            // and 2 both concluded that a lower layer still serves this name
            // (a packaged artifact, or a MetadataService baseline), and an
            // object that is still served must stay registered — retiring it
            // there would turn "reset to artifact default" into an outage,
            // because `assertObjectRegistered` fails CLOSED for the whole data
            // plane. Only "no layer serves it" licenses removal, which is the
            // verdict this branch already carries for the other half.
            //
            // The ADR-0029 extender guard lives in the registry verb (see
            // {@link SchemaRegistry.unregisterObject}) and it THROWS — which
            // this best-effort heal must not propagate: the repository delete
            // has already committed, and the operator's row is gone either
            // way. So the refusal is caught and stated, deliberately NOT left
            // to the silent outer `catch`: an extended object surviving a
            // delete is a real divergence between the store and the runtime,
            // and it must be visible in the log rather than inferred later
            // from a registry that disagrees with `sys_metadata`.
            //
            // ── AND IT NEVER RETIRES A CODE-SHIPPED OBJECT ──
            //
            // The same refusal `removeOverlayEntry` carries one line up, for
            // the same reason: unregistering shipped code that the overlay
            // delete never touched would be a worse bug than the one this
            // closes. It is asked through the protocol's OWN existing predicate
            // ({@link isArtifactBacked} → `SchemaRegistry.getArtifactItem`,
            // which for `object` reads the contributor definition and applies
            // exactly the artifact test the sibling verb applies to the plain
            // key), so this limb inherits that judgement instead of open-coding
            // a second one.
            //
            // Not theoretical, and NOT already covered by the gate at the top of
            // `deleteMetaItem`: that two-tier authorization — which refuses an
            // artifact-backed `object` outright with `not_overridable` — runs
            // only when `environmentId !== undefined`. On a CONTROL-PLANE
            // kernel it is skipped, and `revertCommit`'s soft-remove limb
            // reaches this walk without it either, so the delete can arrive
            // here for a name a code package still ships. Retiring it would
            // take that object off the whole data plane until restart, because
            // `assertObjectRegistered` fails closed.
            //
            // ── [ADR-0029 D9.7] THE LAYER-ADDRESSED VERB RUNS FIRST ──
            //
            // When a packaged owner survives underneath, the tenant's delete
            // removes ONE thing: its overlay LAYER. The packaged definition is
            // already there — its own priority, its own namespace, its own body
            // — so restoring the artifact view is a SUBTRACTION, not a
            // reconstruction. That is what dissolves #6853's measured wall
            // (the delete-time heal needed five values and three of them no
            // longer existed by the time it ran): the judgement moved to write
            // time, where the packaged owner is one lookup away.
            //
            // It also retires #7012's package-binding guard, deliberately and
            // measurably rather than by tidiness. That guard existed because
            // `isArtifactBacked` was FALSIFIED here — an overlay row bound to
            // the packaged owner's id destroyed the packaged contributor at
            // write time, so the predicate answered "not shipped" for an object
            // the package still ships. D9 removes the falsification at its
            // source: the packaged `own` contributor is never spliced out, so
            // the predicate is honest and the case the guard protected cannot
            // reach the retirement limb at all (`removeObjectOverlay` returns
            // first, and `isArtifactBacked` is true besides). What the guard
            // still reached after that was only its own ACCEPTED COST — a
            // package-bound RUNTIME-authored object (Studio's package
            // workspace, #4636), indistinguishable from a shipped one by
            // binding alone, kept listable-but-rowless until restart. With the
            // predicate honest that is no longer the cheap direction, it is
            // simply the wrong answer: nothing ships the name, the row WAS the
            // item, and the operator asked for it to be gone.
            if (
                singular === 'object'
                && !host.isArtifactBacked(singular, name)
                && typeof registry.unregisterObject === 'function'
            ) {
                try {
                    registry.unregisterObject(name);
                } catch (err: any) {
                    console.warn(
                        `[Protocol] object '${name}' was deleted from sys_metadata but stays registered: `
                        + `${err?.message ?? err}`,
                    );
                }
            }
        } catch (error) {
            // [#32366] Best-effort, never silent: the delete has committed and
            // is not failed here, and what stopped the walk is said once.
            console.error(registryHealStoppedMessage(type, name, error));
            // [#33851] …and answered: `revertCommit` reports it per item.
            return { error };
        }
        return undefined;
    }

    /**
     * Ensure a just-PUBLISHED object's physical table exists so it is usable
     * for data CRUD immediately — without a server restart. Registering the
     * object (above) only updates the in-memory registry; the table is created
     * by the driver's schema sync, which otherwise only runs at boot. Without
     * this, inserting into a freshly-published object fails with "no such
     * table" (surfaced as `object_not_found`) until the next restart.
     * Best-effort + non-fatal: drivers without DDL (or read-only datasources)
     * simply no-op, and a sync failure must not abort the publish. Non-fatal is
     * not quiet: a refused sync is reported at `error` with its consequence
     * and fix (#22985), because the publish it follows has already answered
     * success.
     *
     * [#30635] …and to the CALLER: a refused sync returns one `warning`
     * advisory ({@link objectStorageSyncRefusedNotice}) that every door running
     * this sync puts on the 2xx it answers (`saveMetaItem` in publish mode, and
     * through `runPublishSideEffects` `publishMetaItem` and, on the object's
     * `published[]` element, [#30693] `publishPackageDrafts`). A sync that ran, or
     * a type with no storage, returns `undefined`, so a clean answer is
     * unchanged.
     *
     * [#32590] After the sync, the engine's `applyPublishedColumnChanges` brings
     * an EXISTING table's columns to the published declaration, for the
     * changes the driver can make without losing data
     * (`SqlDriver.applyPublishedColumnChanges` names them). Without it a field
     * published `date` → `datetime` kept a `date` column that dropped every time
     * of day, and `storage: { notNull: false }` kept a NOT NULL that refused
     * every write omitting the field. A change the datasource could not apply,
     * or a failure applying them, returns the
     * {@link publishedColumnChangesNotAppliedNotice} warning instead, on the
     * same doors.
     */
    static async ensureObjectStorage(host: Pick<ProtocolHost, 'engine' | 'ensureObjectStorage'>, type: string, name: string): Promise<RuntimeAuthoringIssue | undefined> {
        // [#8862] The `&& type !== 'objects'` limb is GONE. Both call sites
        // hand over a folded value — `saveMetaItem` after
        // `canonicalizeMetaRequestType`, and `runPublishSideEffects` as
        // `args.singularType`, which `promoteDraftForPublish` folds through
        // `PLURAL_TO_SINGULAR` for BOTH its callers (including
        // `publishPackageDrafts`, the one #8820 named as the structural
        // hazard because `listDrafts` returns the draft row's stored type
        // verbatim). Guard-only either way: `type` never reaches
        // `syncObjectSchema`, which takes `name` alone.
        //
        // [#28574] An `object_extension` row is named by its target, so the
        // same sync gives the target's table the columns the extension adds —
        // the DDL path a manifest extension takes at boot, unchanged.
        if (type === OBJECT_EXTENSION_TYPE) return host.ensureObjectStorage('object', name);
        if (type !== 'object') return;
        try {
            await host.engine.syncObjectSchema(name);
        } catch (err: any) {
            // [#22985] `error`, not `warn`, by the one question AGENTS.md
            // "Degradation log levels" turns this on: the publish still
            // answers success and the object is registered and served, while
            // the storage it was published for does not exist. Said once per
            // publish of the object, never per write; the publish is
            // deliberately NOT failed (see the docblock). The driver's refusal
            // is a separate argument, so a multi-line driver error cannot split
            // the line that carries the level.
            console.error(
                `[Protocol] object '${name}' was published but its storage was NOT created or altered — its schema `
                + 'sync was refused. The publish answered success and the object is registered and served, so it '
                + 'looks usable while its writes fail (or drop the columns this publish added) until the sync runs. '
                + "Fix: resolve the driver's refusal (logged after this line), then publish the object again, which "
                + 're-runs this sync, or restart, since the boot syncs every registered object\'s storage.',
                err?.message ?? err,
            );
            return objectStorageSyncRefusedNotice(name, err);
        }
        // [#32590] The publish asks for the column half too, once the additive
        // sync above has run: an existing table's columns follow the published
        // declaration for every change the driver can make without losing data
        // (a `date` → `datetime` widening, a NOT NULL the declaration dropped),
        // so the change table's "passes cleanly" holds for the table, not only
        // the save. An engine without the door (a test double, a metadata-only
        // store) keeps the additive sync it always had.
        if (typeof host.engine.applyPublishedColumnChanges !== 'function') return undefined;
        let columns: PublishedColumnChanges | undefined;
        try {
            columns = await host.engine.applyPublishedColumnChanges(name);
        } catch (err: any) {
            // `error` by the same question as the refused sync above: the
            // publish answers success and the object is served while its table
            // may keep the old column contract. Its OWN catch, so a failure
            // here is never reported as a sync that did not run.
            console.error(
                `[Protocol] object '${name}' was published and its storage synced, but bringing its existing columns `
                + 'to the declaration FAILED — the publish answered success, so the object looks usable while those '
                + "columns may keep the previous contract. Fix: resolve the driver's error (logged after this line), "
                + "then publish the object again; 'os migrate plan' lists each change.",
                err?.message ?? err,
            );
            return publishedColumnChangesNotAppliedNotice(name, [], err);
        }
        const notApplied = columns?.skipped ?? [];
        if (notApplied.length === 0) return undefined;
        console.error(
            `[Protocol] object '${name}' was published but its table did NOT follow the declaration for `
            + `${notApplied.length} column change(s) — the publish answered success, so the object looks usable `
            + 'while those columns keep the previous contract. Fix: resolve the reason the datasource gave '
            + "(after this line), then publish the object again; 'os migrate plan' lists each change.",
            notApplied.map((d) => d.message).join(' | '),
        );
        return publishedColumnChangesNotAppliedNotice(name, notApplied);
    }

    /**
     * Inverse of {@link ensureObjectStorage}: drop an object's physical table.
     * DESTRUCTIVE — deletes the table and all its rows. Only invoked when a
     * delete explicitly opts into storage teardown (see {@link deleteMetaItem}'s
     * `dropStorage`), so publishing an object solely to preview it can be undone
     * without leaving an orphan table. Best-effort: the metadata delete already
     * succeeded, so a failure is not thrown. It is logged, and answered as the
     * notice the delete puts on its `advisories`.
     *
     * [#48252] `from.storage` is where the records were while the object was
     * registered: by now its name routes to the default database.
     */
    static async dropObjectStorage(
        host: Pick<ProtocolHost, 'engine'>, type: string, name: string, from: DroppedObjectStorage = {},
    ): Promise<RuntimeAuthoringIssue | undefined> {
        // [#8862] The `&& type !== 'objects'` limb is GONE. Both call sites
        // are in `deleteMetaItem` and fold at the producer: one passes
        // `singularTypeForRepo` (`PLURAL_TO_SINGULAR[request.type] ??
        // request.type`), the other re-folds the same expression inline.
        // Guard-only: `type` never reaches `dropObjectSchema`, which takes
        // `name` alone. {@link shouldDropStorage} already folded before
        // deciding, so this guard was answering a question settled upstream.
        if (type !== 'object') return;
        try {
            await (from.storage ? host.engine.dropObjectSchema(name, from.storage) : host.engine.dropObjectSchema(name));
            return undefined;
        } catch (err: any) {
            return objectStorageLeftNotice(name, from, err);
        }
    }

    /**
     * [#23514, ADR-0029 D9.9, ADR-0070 TL;DR 1] The D9.9 refusal for an object
     * whose owner is its package-less definition (the `'sys_metadata'`
     * sentinel), so no package owns it: a definition bound to package `Q`
     * beside it is one the one registry entry never serves.
     *
     * Its prescription names the way out that is true in the state it
     * answers, each measured on a real kernel across a boot, with no table
     * dropped and every record kept:
     *
     * | state | the way out |
     * |:--|:--|
     * | a publish save naming `Q`, no package's row stored | delete the package-less definition WITHOUT `dropStorage` (the delete door's default, which keeps the table), then send the save again: `Q`'s row is the owner at once and at every boot |
     * | a DRAFT save naming `Q`, no package's row stored | the same delete, then a PUBLISH-mode save naming `Q` (it serves the object at once), then draft as before. A draft save registers nothing, so a draft sent right after the delete leaves the object unserved until it is published |
     * | rows bound to packages (`Q` or any other) are already stored beside the package-less one (the rows the save door wrote before this refusal existed) | delete each of them by naming its package, then the package-less definition, then a publish-mode save naming `Q`. Each row is named because a delete naming no package resolves to the one binding present, or is refused `409` over two ({@link packagelessAddress}), never to the package-less definition |
     * | one such row, a publish save naming NO package | it is addressed to that row ({@link packagelessAddress}); delete the row, then the same save edits the package-less definition. Over two bindings the save is refused `409` before this refusal |
     * | [#23712] a DRAFT save naming NO package, whose draft address ({@link packagelessDraftAddress}) is a package `Q`'s: one row bound to `Q`, or no such row and a lone draft bound to `Q` | delete the row by naming its package, and with no package-unbound draft stored, discard each package's draft by naming its package (`?state=draft&package=`), then the same save writes the package-less draft. Deleting the row alone leaves `Q`'s draft, which the address then still names |
     * | a promotion of `Q`'s draft (the per-item publish, `publish-drafts`), a draft stored before the package-less row or by a draft save the door addressed to `Q` | the deletes above for the state, then the same publish: the draft stays stored, and its promotion registers it |
     * | a publish naming no package of a draft bound to NO package, which the address adopts into the one stored binding `P` | no publish moves that draft into `P` (measured: with `P`'s row gone it promotes into the package-less definition; one naming `P` answers `NO_DRAFT`). Delete `P`'s row, publish again (it updates the package-less definition), then the package-less DELETE and a publish-mode save naming `P` move the object |
     *
     * The boot (`loadMetaFromDb`) and the write-through
     * ({@link applyObjectRegistryMutation}) meet the third state: the row
     * they register is stored, and each names every package's row.
     *
     * `POST /api/v1/packages/:id/move-in` runs the first row's two steps for
     * the items an author picks (#38150); each prescription here names the
     * narrowest way out for one object.
     *
     * The code is D9.9's, not a new one: the ledger's meaning (a row bound to a
     * package that does not own the object) holds, and the caller's branch is
     * the same one; only the way out differs, and the message carries it. The
     * prescription first: a 4xx message crosses the REST boundary bounded at
     * 500 characters with its tail truncated.
     */
    static unboundOwnerPackageRefusal(name: string, rowPackageId: string, state: UnboundOwnerRefusalState = {},): Error {
        const q = rowPackageId;
        const path = `/api/v1/meta/object/${name}`;
        const tail = state.at === 'registry'
            ? ` The row bound to '${q}' is not registered.`
            : ' Nothing was written.';
        let message: string;
        // [#23514] Every row bound to a package stored beside the package-less
        // one is named by its own `?package=` delete, before the delete naming
        // no package: over such a row that request removes it (one binding) or
        // is refused 409 (two), never the package-less definition.
        const rows = [...new Set(state.storedPackages ?? [])].sort();
        const rowDeletes = rows.map((pkg, i) => (i === 0 ? `DELETE ${path}?package=${pkg}` : `?package=${pkg}`))
            .join(', then ');
        const rowsServed = rows.length === 1
            ? `its definition bound to '${rows[0]}' is never served`
            : `its definitions bound to ${rows.map((pkg) => `'${pkg}'`).join(', ')} are never served`;
        if (rows.length > 0 && state.at === 'promote' && state.adoptedDraft) {
            // Measured: the publish then lands the draft package-less, so the
            // text says so, and names the move into the package as the next step.
            message = `This draft of object '${name}' is bound to no package; a publish naming no package is `
                + `addressed into '${q}', whose row is never served. DELETE ${path}?package=${q}, then publish again: `
                + `the draft lands in the package-less definition. To move it into '${q}' then: the same DELETE with no `
                + `package and no dropStorage (records stay), then save it naming '${q}' in publish mode.` + tail;
        } else if (state.mode === 'draft' && state.namedNoPackage && state.at !== 'promote') {
            // [#23712] A draft save naming no package writes the package's
            // draft the address names. Each step names its package: a delete
            // or discard naming none resolves by the rows the earlier steps
            // leave. With the rows and the package drafts gone, the address is
            // the package-unbound draft (`packagelessDraftAddress`).
            // Every step is a request, in order, spelled as the row deletes
            // above are, so one row and two drafts fit the REST message bound.
            const drafts = [...new Set(state.strandedDrafts ?? [])].sort();
            const steps = [
                ...rows.map((pkg) => `?package=${pkg}`),
                ...drafts.map((pkg, i) => `?state=draft&package=${pkg}${i === 0 ? ' (the draft discard)' : ''}`),
            ];
            message = `A draft save naming no package of object '${name}' writes a draft bound to '${q}', which no `
                + 'publish can serve: the object is served by its package-less definition. First '
                + `DELETE ${path}${steps.join(', then ')}, then send this save again: it writes the package-less `
                + 'draft.' + tail;
        } else if (rows.length > 0 && state.namedNoPackage) {
            // A save naming no package is addressed to the one binding present.
            message = `A save naming no package of object '${name}' is addressed to its stored definition bound to `
                + `'${q}', which is never served: the object is served by its definition bound to no package. `
                + `Delete the '${q}' row first (REST: DELETE ${path}?package=${q}), then send this save again: it `
                + 'then saves the package-less definition.' + tail;
        } else if (rows.length > 0) {
            // [#23514] A promotion's last step NAMES the draft's package: a
            // publish naming none resolves by the rows the deletes leave, and
            // can then address another draft (`packagelessDraftAddress`).
            const finish = state.at === 'promote'
                ? `POST ${path}/publish?package=${q}`
                : `save it naming '${q}' in publish mode`;
            // Every step is a request, in order, so the whole way out fits the
            // REST message bound with two packages' rows and long names.
            message = `Object '${name}' is served by its package-less definition; ${rowsServed}. To move it into `
                + `'${q}': ${rowDeletes}, then the same DELETE with no package and no dropStorage (the table and `
                + `records stay), then ${finish}.` + tail;
        } else if (state.at === 'promote') {
            // The draft is stored and stays stored: after the delete, its
            // promotion is the save that moves the object (it registers).
            message = `Move object '${name}' into package '${q}' first: delete its package-less definition without `
                + `dropStorage, which keeps its table and records (REST: DELETE ${path} with no package `
                + `parameter), then POST ${path}/publish?package=${q}: the draft then serves the object at once.` + tail;
        } else if (state.mode === 'draft') {
            message = `Move object '${name}' into package '${q}' first: delete its package-less definition without `
                + `dropStorage, which keeps its table and records (REST: DELETE ${path} with no package parameter), `
                + `then save it naming '${q}' in publish mode, which serves it at once, and draft after that. A draft `
                + 'save registers nothing, so a draft sent first leaves the object unserved until it is published.'
                + tail;
        } else {
            message = `Move object '${name}' into package '${q}' first: delete its package-less definition `
                + 'without dropStorage, which keeps its table and records (REST: DELETE '
                + `${path} with no package parameter; in process: deleteMetaItem without `
                + 'packageId), then send this save again. Nothing was written: the object is held by a definition '
                + `bound to no package, and an object has one registry entry, so a definition bound to `
                + `'${q}' would never be served.`;
        }
        const err: any = new Error(message);
        err.code = 'OBJECT_OVERLAY_PACKAGE_MISMATCH';
        err.status = 422;
        err.packageId = rowPackageId;
        err.ownerPackageId = null;
        err.docs = 'docs/adr/0029-kernel-object-ownership-and-platform-objects-decomposition.md';
        return err;
    }

    /**
     * [#23415, ADR-0048] The refusal of a delete that asks to drop an object's
     * table ({@link shouldDropStorage} says yes) while another stored row of
     * the object stays after it. A `sys_metadata` row is keyed by its package,
     * so one object can hold one row per package (and a package-less row), and
     * every such row serves the object over the ONE table its name maps to.
     * Dropping the table with one of them left the others' object served
     * with its records gone: measured at `DELETE
     * /api/v1/meta/object/NAME?package=P&dropStorage=true` on a booted
     * showcase, `200` with a receipt naming Q's remaining row, then `500` on
     * the object's next data read.
     *
     * Refused, not skipped: an explicit `dropStorage` that drops nothing would
     * be an opt-in the runtime does not honour while the receipt answers
     * success. Refused before any write, so nothing is deleted and the request
     * succeeds once the remedy is applied: without `dropStorage` (this row
     * goes, the table stays), or with the object's last row.
     *
     * The rows that count are the ones the delete's own address read
     * ({@link packagelessAddress}) holds: the environment's ACTIVE rows of the
     * object. A draft row is not one: a draft is never materialised and never
     * served, so it holds no records, and the last active row's delete still
     * drops the table it was the last to serve.
     *
     * `RESOURCE_CONFLICT` / 409, no code minted: the standard catalog's member
     * for a refusal that comes from environment state rather than the request
     * (the same request is accepted once the other rows are gone), as
     * {@link packagelessAddressAmbiguityRefusal} answers for the same rows.
     * The prescription first, because a 4xx message crosses the REST boundary
     * bounded at 500 characters with its tail truncated.
     */
    static dropStorageRemainingRowsRefusal(type: string,
            name: string,
            deletedPackage: string | null,
            remainingPackages: readonly string[],
            unboundRemains: boolean,
            /** [ADR-0150 D3] Stated for a delete that named no package: what the refusal may not name. */
            hidden?: HiddenHolderOf,): Error & { code: 'RESOURCE_CONFLICT'; status: 409 } {
        const which = deletedPackage !== null && hidden?.(deletedPackage) === undefined ? ` (package=${deletedPackage})` : '';
        const err = new Error(
            'Send the delete again without dropStorage to remove this row and keep the table, or delete the '
            + "object's other rows first and drop the table with the last one. Nothing was deleted. "
            + `After this delete${which}, ${type} '${name}' is still served: `
            + `${remainingRowsPhrase(remainingPackages, unboundRemains, 'row', hidden)}, and the object's records are in its table. `
            + "dropStorage drops an object's table only with the object's last row.",
        ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
        err.code = 'RESOURCE_CONFLICT';
        err.status = 409;
        return err;
    }
}

/**
 * [#30635] The rule id of the advisory a save or publish answers with when the
 * object's storage sync was refused. Stable across releases: the key a client
 * groups or suppresses the notice by.
 */
export const OBJECT_STORAGE_SYNC_REFUSED = 'object-storage-sync-refused';

/**
 * [#32590] The column changes a publish asked the engine to apply (its
 * `applyPublishedColumnChanges`), read structurally: the driver's drift
 * entries, applied and not.
 */
export interface PublishedColumnChanges {
    applied: ReadonlyArray<{ table: string; column?: string; op: { type: string } }>;
    skipped: ReadonlyArray<{ table: string; column?: string; op: { type: string }; message: string }>;
}

/**
 * [#32590] The rule id of the advisory a save or publish answers with when the
 * object's table did not follow its declaration for a column change the
 * publish asked the driver to apply. Stable across releases, like {@link OBJECT_STORAGE_SYNC_REFUSED}.
 */
export const OBJECT_COLUMN_CHANGES_NOT_APPLIED = 'object-column-changes-not-applied';

/**
 * [#32590] The caller's half of a column change the publish could not apply —
 * the datasource cannot perform it (the Turso REMOTE transport runs no table
 * rebuild) or its DDL failed — or of a failure applying them at all (`err`):
 * one `warning` on the answer's `advisories`, beside the `error` line the
 * operator reads, on the same doors and in the same shape as
 * {@link objectStorageSyncRefusedNotice}. Names each column and the change; the
 * datasource's reason stays in the server log, and a thrown failure's text is
 * quoted only under the rule {@link objectStorageSyncRefusedNotice} follows.
 */
export function publishedColumnChangesNotAppliedNotice(
    name: string,
    notApplied: PublishedColumnChanges['skipped'],
    err?: unknown,
): RuntimeAuthoringIssue {
    const changes = notApplied.map((d) => `'${d.column ?? d.table}' (${d.op.type})`).join(', ');
    const what = err === undefined
        ? `its table did not follow the declaration for ${changes}`
        : `bringing its table's columns to the declaration failed (${clientFacingFailureText(err, 'the reason is in the server log')})`;
    return {
        rule: OBJECT_COLUMN_CHANGES_NOT_APPLIED,
        severity: 'warning',
        where: `object "${name}"`,
        path: '',
        message:
            `object '${name}' was saved and is served, but ${what}: a column whose type or constraint was changed `
            + 'keeps the previous one, so writes to it are refused or stored the old way until the change is applied.',
        hint:
            "The server log names the datasource's reason. Run 'os migrate plan', which lists each change with what "
            + 'can apply it, or publish the object again once the reason is resolved.',
    };
}

/**
 * [#30635] The caller's half of a refused object-storage sync: one `warning`
 * on the answer's `advisories`, beside the #22985 `error` line the operator
 * reads. The answer stays the success it already was (the item is published,
 * registered and served); this says its storage did not follow, so the
 * author does not find out only when reads and writes against it fail.
 *
 * `path` is empty: the finding is about the object as a whole. The driver's
 * text is quoted only when the driver declared it a client refusal (a 4xx
 * `status`), the rule every report riding a 2xx on these doors follows
 * ({@link clientFacingFailureText}); any other failure is named as being in
 * the server log, where the `error` line carries it whole.
 *
 * [#32958] The text names no door: the save, publish, rollback and revert
 * doors all raise it, so it says "this change" and its hint names only the
 * remedies that work from each of them (a restart, or the next live write of
 * the object, both of which run the sync again).
 */
export function objectStorageSyncRefusedNotice(name: string, err: unknown): RuntimeAuthoringIssue {
    const reason = clientFacingFailureText(err, 'the reason is in the server log');
    return {
        rule: OBJECT_STORAGE_SYNC_REFUSED,
        severity: 'warning',
        where: `object "${name}"`,
        path: '',
        message:
            `object '${name}' is registered and served, but its storage was NOT created or altered: `
            + `the datasource refused its schema sync (${reason}). Until the sync runs, reads and writes `
            + 'against it fail, or miss the columns this change added.',
        hint:
            "Resolve the datasource's refusal, then run the storage sync again: restarting the server syncs "
            + 'the storage of every registered object, and so does the next live write of this object.',
    };
}

/**
 * [#33005] What {@link ProtocolRegistryHydrationFacet.applyObjectRegistryMutation}
 * answers when the registry refused the object it was asked to register: the
 * thrown value, whole. The row is already persisted; this is the one fact the
 * write-through used to keep to a `warn` line.
 *
 * [#33851] The write-through answers a non-object branch's fault in this
 * shape too, to a caller that asked ({@link RegistryWriteThroughRequest.answerFaults}).
 */
export interface ObjectRegistryRefusal {
    readonly error: unknown;
}

/**
 * [#33851] What {@link ProtocolRegistryHydrationFacet.restoreArtifactRegistryView}
 * answers when its walk stopped (a throw, logged at `error` as before) or a row
 * still stored was refused by the registry: the thrown or refused value, whole.
 * The row removal is already committed; this is the fact the heal used to keep
 * to its log line.
 */
export interface RegistryHealStop {
    readonly error: unknown;
}

/**
 * What {@link ProtocolRegistryHydrationFacet.applyRegistryWriteThrough} is
 * asked to make live: the row's type, name and body, its binding and scope.
 */
export interface RegistryWriteThroughRequest {
    type: string;
    name: string;
    item?: any;
    packageId?: string | null;
    /** The row's org scope — `null` for an env-wide row. [#6602] */
    organizationId: string | null;
    /**
     * [#23198] The binding the write moved the row from, when it moved it
     * (an orphan adoption): `null` for the package-less row. See
     * {@link HydrationOptions}.
     */
    reboundFrom?: { readonly packageId: string | null };
    /**
     * [#33851] `true`: a non-object branch whose registration throws (the
     * `object_extension` registration, the overlay hydration) answers the
     * fault as the object branch answers the registry's refusal, beside the
     * `warn` line it logs. `revertCommit` asks, so a revert whose restored
     * body the registry does not serve answers the item in `failed[]`
     * (ADR-0067 D3, the method's docblock: a revert that answers success is
     * one the running process has acted on).
     *
     * Left unset, the fault is only logged and the answer is `undefined`, as
     * before. The save and publish doors leave it unset: they report a
     * returned refusal as an object's (`object-registry-refused`), and their
     * answers for every other type do not change.
     */
    answerFaults?: boolean;
}

/**
 * [#33005] The rule id of the advisory a publish answers with when the runtime
 * registry refused an object the publish made live. Stable across releases,
 * like {@link OBJECT_STORAGE_SYNC_REFUSED}: the key a client groups, suppresses
 * or acts on the notice by.
 */
export const OBJECT_REGISTRY_REFUSED = 'object-registry-refused';

/**
 * [#33005] A door that answers success over a registry write-through the
 * registry refused: one `error` line for the operator, then one `warning` for
 * the caller, on the doors and in the shape of
 * {@link objectStorageSyncRefusedNotice}. `error` by AGENTS.md "Degradation log
 * levels": the publish answers success and its definition is stored, while the
 * object is not served, so a seed load or data read against it answers
 * `OBJECT_NOT_FOUND` until something registers it. Said once per refused object
 * of a write; the write is deliberately NOT failed (ADR-0067 D2: the registry
 * mutation runs after the metadata commit). The thrown text is a separate
 * argument, and reaches the caller only under {@link clientFacingFailureText}.
 */
export function reportObjectRegistryRefusal(name: string, refusal: ObjectRegistryRefusal): RuntimeAuthoringIssue {
    const err = refusal.error as { message?: unknown } | undefined;
    console.error(
        `[Protocol] object '${name}' was published but the runtime registry REFUSED it — its definition is stored `
        + 'and the publish answered success, so it looks usable while every data read, write and seed load against '
        + 'it answers OBJECT_NOT_FOUND until it is registered. Fix: resolve the registry\'s refusal (logged after '
        + 'this line), then publish the object again, which re-runs the registration, or restart, since the boot '
        + 'registers every stored object.',
        err?.message ?? refusal.error,
    );
    return {
        rule: OBJECT_REGISTRY_REFUSED,
        severity: 'warning',
        where: `object "${name}"`,
        path: '',
        message:
            `object '${name}' was published, but the runtime registry refused it `
            + `(${clientFacingFailureText(refusal.error, 'the reason is in the server log')}), so it is NOT served: `
            + 'until it is registered, data reads, writes and seed loads against it answer OBJECT_NOT_FOUND.',
        hint:
            "Resolve the registry's refusal, then publish the object again (which re-runs the registration), "
            + 'or restart the server, which registers every stored object.',
    };
}
