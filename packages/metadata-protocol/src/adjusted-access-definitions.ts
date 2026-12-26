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

import {
    createPermissionSetComposer,
    positionGrantedSets,
    readPositionAdjustment,
    type SecurityCatalogEntry,
    type SecurityCatalogReader,
    type SecurityCatalogRegistry,
} from '@objectstack/core';

type Definition = Record<string, unknown>;

/** The registry reads the joins make. */
export interface AdjustmentRegistry {
    listItems(type: string): readonly unknown[];
    getPackage?(id: string): { manifest?: unknown } | undefined;
}

function isDefinition(value: unknown): value is Definition {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `registry`, listing each type once: the joins list the adjustments anew for every item they are asked about. */
function listingOnce(registry: AdjustmentRegistry): AdjustmentRegistry {
    const listed = new Map<string, readonly unknown[]>();
    return {
        listItems: (type) => {
            let items = listed.get(type);
            if (items === undefined) listed.set(type, (items = registry.listItems(type) ?? []));
            return items;
        },
        getPackage: (id) => registry.getPackage?.(id),
    };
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
 * from one that never named a set. A position nothing adjusts is returned as it
 * is, the same object.
 */
export async function positionsInForce(registry: AdjustmentRegistry, positions: readonly unknown[]): Promise<unknown[]> {
    const once = listingOnce(registry) as SecurityCatalogRegistry;
    const catalog = {
        positionAdjustment: (entry: SecurityCatalogEntry) => readPositionAdjustment(once, entry),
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
        if (granted.adjustment === 'none') return item;
        return {
            ...item,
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
 * rights and no change made in Setup, so the two are compared as authored.
 */
export async function accessInForce(
    registry: Partial<AdjustmentRegistry> | null | undefined,
    listed: { permissions: unknown[]; positions: unknown[] },
    written?: string,
): Promise<{ permissions: unknown[]; positions: unknown[] }> {
    if (typeof registry?.listItems !== 'function') return listed;
    const readable = registry as AdjustmentRegistry;
    try {
        const permissions = permissionSetsInForce(readable, listed.permissions).map((set, i) => {
            const own = listed.permissions[i];
            return written !== undefined && isDefinition(own) && own.name === written ? own : set;
        });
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
