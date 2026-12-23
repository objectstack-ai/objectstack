// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 15] The artifact registry's lookups of
 * `ObjectStackProtocolImplementation` (ADR-0010 metadata protection): the
 * artifact an installed code package registered for an item
 * (`lookupArtifactItem`), every package's artifact for it
 * (`shippedArtifactsOf`), the packages that can ship an item of a type
 * (`shippingPackagesOf`), and the item-lock resolution's artifact layer over
 * them (`artifactLockLayerAt`), moved out of `protocol.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same registry reads, in
 * the same order, answering the same artifacts.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps every method — the published `dist/*.d.ts` lists each one's
 * name, docblock and declared signature — and each body is one literal of
 * exactly the {@link ArtifactLookupHost} members that method reads, plus a
 * `.call`. The engine is handed over as a getter, so the body reads the
 * protocol's engine at call time. A method is handed over as a closure that
 * calls it on the protocol at call time, so a test double or spy set on the
 * instance is still the one the body reaches. That holds between the four
 * functions here too: `shippedArtifactsOf` reaches the lookup and the
 * shipping-package read through the class methods, not by calling the
 * functions below directly. Every other reader of these four methods keeps
 * calling the class method.
 *
 * #22024's call-site pin (`protocol.lookup-artifact-item-call-sites.test.ts`)
 * scans this module beside `protocol.ts`: the lookup's definition and
 * `shippedArtifactsOf`'s three calls of it live here now.
 *
 * What the bodies read at module level they import from where `protocol.ts`
 * imported it; `ShippingPackages` is `protocol.ts`'s own exported type.
 * Nothing re-exports this module, so the published surface does not move.
 *
 * [ADR-0150 D4, #33456] Since the move, `lookupArtifactItem` takes one more
 * argument, an action's owner key: the by-name body is
 * `lookupArtifactItemByName`, unedited, and the owner-key rule wraps it.
 */

import { boundObjectOf } from '@objectstack/metadata/stored-item-package';
import { isCodeArtifactBody } from '@objectstack/metadata-core';
import { pluralToSingular } from '@objectstack/spec/shared';
import { resolveArtifactLockLayer, type ItemAddress } from './item-lock.js';
import type { ObjectStackProtocolImplementation, ShippingPackages } from './protocol.js';

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of the
 * members IT reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface ArtifactLookupHost {
    readonly engine: ObjectStackProtocolImplementation['engine'];
    lookupArtifactItem: ObjectStackProtocolImplementation['lookupArtifactItem'];
    shippingPackagesOf: ObjectStackProtocolImplementation['shippingPackagesOf'];
    shippedArtifactsOf: ObjectStackProtocolImplementation['shippedArtifactsOf'];
}

/**
 * [ADR-0150 D4, #33456] The owner key an `action` artifact must be bound to
 * for {@link lookupArtifactItem} to answer it: the object of the item the
 * envelope is for, `undefined` for an object-less one. `besides` asks instead
 * for the named package's next artifact of the name, whatever its object, that
 * is not among these: how {@link shippedArtifactsOf} reads every one of them.
 */
export type ArtifactOwnerKey =
    | { readonly object: string | undefined }
    | { readonly besides: readonly unknown[] };

/**
 * [ADR-0150 D4] The first `wanted` one of the `action` artifacts package
 * `packageId` ships under `name`, one per object it binds: a by-name lookup
 * answers one of them. None on a registry without the read.
 */
function ownActionArtifactOf(registry: any, name: string, packageId: string, wanted: (own: unknown) => boolean): unknown {
    const own: unknown = typeof registry?.getPackageOwnActions === 'function' ? registry.getPackageOwnActions(name, packageId) : [];
    for (const action of Array.isArray(own) ? own : []) if (isCodeArtifactBody(action) && wanted(action)) return action;
    return undefined;
}

/** The body of `ObjectStackProtocolImplementation#lookupArtifactItem`; the method's docblock there is its contract. */
export function lookupArtifactItem(
    this: Pick<ArtifactLookupHost, 'engine'>,
    type: string, name: string, currentPackageId?: string, member?: string, owner?: ArtifactOwnerKey,
): unknown {
    const artifact = lookupArtifactItemByName.call(this, type, name, currentPackageId, member);
    const singular = pluralToSingular(type);
    if (owner === undefined || singular !== 'action') return artifact;
    const registry = (this.engine as any)?.registry;
    if ('besides' in owner) {
        return currentPackageId === undefined ? undefined
            : ownActionArtifactOf(registry, name, currentPackageId, (own) => !owner.besides.includes(own));
    }
    // [ADR-0150 D4, #33456] An action is keyed `(package, object, name)`: an
    // artifact bound to another owner key is another item, and lends this one
    // no envelope. A package-less item's holder is the ONE package whose own
    // artifact is bound to the item's owner key; none, or two, and no
    // artifact answers (an ambiguity is not guessed).
    const onKey = (own: unknown): boolean => own !== undefined && boundObjectOf(own) === owner.object;
    if (currentPackageId) return onKey(artifact) ? artifact : ownActionArtifactOf(registry, name, currentPackageId, onKey);
    // [#34258] With no package named, the by-name answer is the FIRST
    // registered holder's artifact, so it is that answer only when no other
    // package's artifact is bound to the key (below): two holders at the key,
    // one disabled, wore the disabled one's envelope when it registered
    // first, and the read withheld the environment's row with it.
    const boundToKey = artifact !== undefined && boundObjectOf(artifact) === owner.object ? artifact : undefined;
    if (typeof registry?.packageScopedHoldersOf !== 'function') return boundToKey;
    let holders: unknown;
    try {
        holders = registry.packageScopedHoldersOf(singular, name, null, { includeDisabledPackages: true });
    } catch {
        return boundToKey;
    }
    const owners: Array<{ _packageId?: unknown }> = [];
    for (const packageId of new Set(Array.isArray(holders) ? holders : [])) {
        const byName = lookupArtifactItemByName.call(this, type, name, packageId, member);
        const own = (onKey(byName) ? byName : ownActionArtifactOf(registry, name, packageId, onKey)) as { _packageId?: unknown } | undefined;
        if (own !== undefined && own._packageId === packageId) owners.push(own);
    }
    if (owners.length === 1) return owners[0];
    // [#34258, #32354, ADR-0150 D3] …and of two or more, a disabled package
    // holds no name: the ONE enabled package whose own artifact is bound to
    // the key lends the envelope, as with the disabled holder absent. Two
    // enabled, or none, and the answer is the one before #34258: the first
    // holder's artifact when it is bound to the key (the bare read refuses two
    // enabled holders before any envelope), else none.
    const enabled = typeof registry.isPackageDisabled === 'function'
        ? owners.filter((own) => registry.isPackageDisabled(own._packageId) !== true)
        : [];
    return enabled.length === 1 ? enabled[0] : boundToKey;
}

/** The artifact {@link lookupArtifactItem} answers by name alone, as it did before #33456. */
function lookupArtifactItemByName(
    this: Pick<ArtifactLookupHost, 'engine'>,
    type: string, name: string, currentPackageId?: string, member?: string,
): unknown {
    const registry = (this.engine as any)?.registry;
    if (!registry) return undefined;
    const singular = pluralToSingular(type);
    // Prefer the artifact-only lookup: it scans composite
    // (`<packageId>:<name>`) entries first, so an overlay row hydrated
    // into the plain key (getMetaItems / loadMetaFromDb) can never
    // shadow the packaged artifact's protection envelope (ADR-0010
    // §3.3 — pre-fix, that shadow made a `_lock: full` app read back
    // as unlocked after PUT+GET until restart). `currentPackageId`
    // (ADR-0048) makes that scan package-scoped (prefer-local).
    if (typeof registry.getArtifactItem === 'function') {
        return registry.getArtifactItem(singular, name, currentPackageId, member)
            ?? registry.getArtifactItem(type, name, currentPackageId, member);
    }
    // Partial registry mocks in tests — fall back to getItem and apply
    // the same package-provenance filter inline.
    if (typeof registry.getItem !== 'function') return undefined;
    const item = registry.getItem(singular, name, currentPackageId) ?? registry.getItem(type, name, currentPackageId);
    if (!item || !(item as any)._packageId || (item as any)._packageId === 'sys_metadata') {
        return undefined;
    }
    return item;
}

/** The body of `ObjectStackProtocolImplementation#artifactLockLayerAt`; the method's docblock there is its contract. */
export function artifactLockLayerAt(
    this: Pick<ArtifactLookupHost, 'shippedArtifactsOf'>,
    address: ItemAddress, shipping?: ShippingPackages,
): readonly unknown[] {
    return resolveArtifactLockLayer(address, () => this.shippedArtifactsOf(address.type, address.name, shipping));
}

/** The body of `ObjectStackProtocolImplementation#shippedArtifactsOf`; the method's docblock there is its contract. */
export function shippedArtifactsOf(
    this: Pick<ArtifactLookupHost, 'lookupArtifactItem' | 'shippingPackagesOf'>,
    type: string, name: string, shipping?: ShippingPackages, member?: string,
): unknown[] {
    const shipped: unknown[] = [];
    const add = (artifact: unknown): void => {
        if (artifact !== undefined && artifact !== null && !shipped.includes(artifact)) shipped.push(artifact);
    };
    add(this.lookupArtifactItem(type, name, undefined, member));
    if (pluralToSingular(type) === 'object') return shipped;
    const packages = shipping ?? this.shippingPackagesOf(type);
    for (const packageId of new Set([...(packages.byName.get(name) ?? []), ...packages.anyName])) {
        const own = this.lookupArtifactItem(type, name, packageId, member) as { _packageId?: unknown } | undefined;
        if (own?._packageId === packageId) add(own);
        // [ADR-0150 D4] …and the package's actions of the name on its other objects.
        if (pluralToSingular(type) !== 'action') continue;
        for (let more: unknown; (more = this.lookupArtifactItem(type, name, packageId, member, { besides: shipped })) !== undefined && !shipped.includes(more);) add(more);
    }
    return shipped;
}

/** The body of `ObjectStackProtocolImplementation#shippingPackagesOf`; the method's docblock there is its contract. */
export function shippingPackagesOf(
    this: Pick<ArtifactLookupHost, 'engine'>,
    type: string,
): ShippingPackages {
    const registry = (this.engine as any)?.registry;
    const byName = new Map<string, Set<string>>();
    const anyName = new Set<string>();
    if (!registry) return { byName, anyName };
    const isPackage = (id: unknown): id is string => typeof id === 'string' && id !== '' && id !== 'sys_metadata';
    const listing = (read: () => unknown): readonly unknown[] => {
        try {
            const listed = read();
            return Array.isArray(listed) ? listed : [];
        } catch {
            return []; // See this method's header: the package-less lookup still answers.
        }
    };
    if (typeof registry.listItems === 'function') {
        for (const spelling of new Set([pluralToSingular(type), type])) {
            for (const entry of listing(() => registry.listItems(spelling))) {
                const { _packageId: id, name } = (entry ?? {}) as { _packageId?: unknown; name?: unknown };
                if (!isPackage(id)) continue;
                if (typeof name !== 'string') {
                    anyName.add(id);
                    continue;
                }
                const ids = byName.get(name);
                if (ids) ids.add(id);
                else byName.set(name, new Set([id]));
            }
        }
    }
    if (typeof registry.getAllPackages === 'function') {
        const canTell = typeof registry.isPackageDisabled === 'function';
        for (const record of listing(() => registry.getAllPackages())) {
            const r = record as { manifest?: { id?: unknown }; id?: unknown } | null | undefined;
            const id = r?.manifest?.id ?? r?.id;
            if (isPackage(id) && (!canTell || registry.isPackageDisabled(id))) anyName.add(id);
        }
    }
    return { byName, anyName };
}
