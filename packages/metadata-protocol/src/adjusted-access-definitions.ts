// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The permission sets and positions the save door judges a flow by, as they are
 * in force: an installed app's own item with what an administrator changed on
 * it in Setup.
 *
 * Setup never edits an app's set or position. It stores the difference as an
 * item of its own (`permission_extension`, `position_extension`), and a run
 * joins the two where it reads its rights. A list of the `permission` and
 * `position` items alone therefore holds rights nobody has: one Setup took away
 * is still there, and one Setup gave is missing.
 *
 * Both joins are the run's own, from `@objectstack/core`:
 * {@link createPermissionSetComposer} for a set and {@link positionGrantedSets}
 * for a position. They read the engine registry, which the run reads too, so a
 * save asks the store nothing more, and on a server that has not yet heard of an
 * adjustment made on another one the save and the run there still agree.
 */

import { AUDIENCE_ANCHOR_POSITIONS } from '@objectstack/spec/identity';
import { packageResolutionClosure, type PackageClosureRegistry } from '@objectstack/metadata-core';
import {
    createPermissionSetComposer,
    positionGrantedSets,
    readPositionAdjustment,
    type SecurityCatalogEntry,
    type SecurityCatalogReader,
    type SecurityCatalogRegistry,
} from '@objectstack/core';

type Definition = Record<string, unknown>;

/** The registry reads the joins make, and those that say which set a position's name means. */
export interface AdjustmentRegistry extends PackageClosureRegistry {
    listItems(type: string): readonly unknown[];
    getItem?(type: string, name: string): unknown;
    getArtifactItem?(type: string, name: string, packageId?: string): unknown;
}

function isDefinition(value: unknown): value is Definition {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `registry` with its lists answered by `listItems` instead; every other read is its own. */
export function withListing(registry: AdjustmentRegistry, listItems: AdjustmentRegistry['listItems']): AdjustmentRegistry {
    const { getItem, getArtifactItem } = registry;
    return {
        listItems,
        getPackage: (id) => registry.getPackage?.(id),
        getAllPackages: () => registry.getAllPackages?.() ?? [],
        residualOwnerDependenciesOf: (id) => registry.residualOwnerDependenciesOf?.(id),
        ...(typeof getItem === 'function' ? { getItem: (type, name) => getItem.call(registry, type, name) } : {}),
        ...(typeof getArtifactItem === 'function'
            ? { getArtifactItem: (type, name, packageId) => getArtifactItem.call(registry, type, name, packageId) } : {}),
    };
}

/** `registry`, listing each type once: the joins list the adjustments anew for every item they are asked about. */
function listingOnce(registry: AdjustmentRegistry): AdjustmentRegistry {
    const listed = new Map<string, readonly unknown[]>();
    return withListing(registry, (type) => {
        let items = listed.get(type);
        if (items === undefined) listed.set(type, (items = registry.listItems(type) ?? []));
        return items;
    });
}

/**
 * The package a run reads a position's set names from, or `null` for a caller
 * with no package: `referenceCaller` in core's `security-catalog.ts`, over the
 * registry's reads. Only the position a package ships names that package's
 * sets; `everyone` and `guest`, a position saved in this environment and an
 * override of a package's position name the environment's.
 */
function setNamesCaller(registry: AdjustmentRegistry, position: Definition & { name: string }): string | null {
    const owner = packageOf(position);
    if (owner === undefined || (AUDIENCE_ANCHOR_POSITIONS as readonly string[]).includes(position.name)) return null;
    const served = registry.getItem?.('position', position.name);
    if (served === undefined || served === null || registry.getArtifactItem === undefined) return owner;
    return registry.getArtifactItem('position', position.name, owner) === served ? owner : null;
}

/** The package an item says it came from; a row restored from the store alone names none. */
function packageOf(item: Definition): string | undefined {
    const id = item._packageId;
    return typeof id === 'string' && id !== '' && id !== 'sys_metadata' ? id : undefined;
}

/**
 * Each of `permissionSets` as it is in force: the app's set with Setup's
 * changes, or, when the stored change cannot be read, the closed set the run
 * then uses. A set nothing adjusts is returned as it is, the same object.
 */
export function permissionSetsInForce(registry: AdjustmentRegistry, permissionSets: readonly unknown[]): unknown[] {
    const composer = createPermissionSetComposer(listingOnce(registry));
    return permissionSets.map((set) => (isDefinition(set) ? composer.compose(set, undefined)?.definition ?? set : set));
}

/**
 * Each of `positions` with the sets it gives now in `permissionSets`: the app's
 * sets less those Setup removed, then those Setup added; none when the stored
 * change cannot be read. An adjusted position also carries `_adjustment`, the
 * mark `/meta` serves it with, so a reader can tell a position Setup emptied
 * from one that never named a set.
 *
 * Every position says in `_setScope` which set each of those names means, since
 * two packages may each hold one of the name (ADR-0150 D3, D7): `caller` names
 * the sets, `reach` is the packages its dependencies give it, and `added` holds
 * the package written on each set Setup added (`null`: none). The rule
 * `flow-decider-write-ungranted` resolves the names by it, over the sets the
 * write leaves. It is a mark for that rule: neither stored nor served.
 */
export async function positionsInForce(registry: AdjustmentRegistry, positions: readonly unknown[]): Promise<unknown[]> {
    const once = listingOnce(registry);
    const reached = new Map<string, string[]>();
    const reachOf = (caller: string): string[] => {
        let reach = reached.get(caller);
        if (reach === undefined) reached.set(caller, (reach = [...packageResolutionClosure(once, caller)]));
        return reach;
    };
    const catalog = {
        positionAdjustment: (entry: SecurityCatalogEntry) => readPositionAdjustment(once as SecurityCatalogRegistry, entry),
    } as SecurityCatalogReader;
    return Promise.all(positions.map(async (item) => {
        if (!isDefinition(item) || typeof item.name !== 'string') return item;
        const granted = await positionGrantedSets(catalog, {
            type: 'position',
            name: item.name,
            definition: item,
            source: 'registry',
            ...(typeof item._packageId === 'string' ? { packageId: item._packageId } : {}),
        });
        const caller = setNamesCaller(once, item as Definition & { name: string });
        const _setScope = {
            caller,
            reach: caller === null ? [] : reachOf(caller),
            added: Object.fromEntries(granted.sets.filter((set) => set.origin === 'added').map((set) => [set.name, set.package ?? null])),
        };
        if (granted.adjustment === 'none') return { ...item, _setScope };
        return {
            ...item,
            _setScope,
            permissionSets: granted.sets.map((set) => set.name),
            _adjustment: { status: granted.adjustment },
        };
    }));
}

/**
 * Both lists as they are in force, for a write that is judged by them. A
 * registry that cannot answer leaves both as listed: gathering what a write is
 * judged against never fails the write.
 *
 * `written` is the permission set the write itself saves. It stays as listed,
 * because the write is judged against it: the saved body states the set's own
 * rights and no change made in Setup, so the two are compared as authored. A
 * set of its name in another package is not it, and is read as in force.
 */
export async function accessInForce(
    registry: Partial<AdjustmentRegistry> | null | undefined,
    listed: { permissions: unknown[]; positions: unknown[] },
    written?: { readonly name: string; readonly packageId?: string | null },
): Promise<{ permissions: unknown[]; positions: unknown[] }> {
    if (typeof registry?.listItems !== 'function') return listed;
    const readable = registry as AdjustmentRegistry;
    try {
        const isWritten = (set: unknown): boolean => written !== undefined && isDefinition(set) && set.name === written.name
            && (!written.packageId || (packageOf(set) ?? written.packageId) === written.packageId);
        const permissions = permissionSetsInForce(readable, listed.permissions)
            .map((set, i) => (isWritten(listed.permissions[i]) ? listed.permissions[i] : set));
        return { permissions, positions: await positionsInForce(readable, listed.positions) };
    } catch (error) {
        console.warn(
            `[Protocol] the runtime authoring gate could not read what was changed in Setup on permission sets and `
            + `positions: ${(error as { message?: string } | null)?.message ?? String(error)}. This write is NOT `
            + `blocked, but a warning about who may write a flow step reads the rights as the apps ship them.`,
        );
        return listed;
    }
}
