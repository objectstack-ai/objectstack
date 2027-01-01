// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44622, ADR-0150 D4, ADR-0010 §3.3] The object in an action's lock address.
 *
 * One app may ship two actions of one name, on two objects, or on an object
 * and on none. They are two items, so a `_lock` on one of them binds that one
 * only. The `_lock` gate is asked by type, name and package, which is the
 * address of both; this module says which of them a write touches:
 *
 *  - **written**: the action the write leaves behind or removes. A save names
 *    it in its body; a publish promotes the stored draft's, a rollback the
 *    numbered version's, and a delete removes the stored row's.
 *  - **replaced**: the action whose stored row the write would take the place
 *    of. `sys_metadata` keeps one row per type, name and package, so a save of
 *    the open action over a stored customization of the locked one would
 *    remove the locked one's customization. Its lock binds as well.
 *
 * A body that cannot be read, a request that finds no draft, version or row,
 * and an object the package does not ship the name on all leave the action
 * unnamed, and an unnamed action keeps the strict answer: the lock of either
 * binds ({@link resolveArtifactLockLayer}).
 */

import { boundObjectOf } from '@objectstack/metadata/stored-item-package';
import { extractProtection } from '@objectstack/spec/kernel';
import { resolveArtifactLockLayer, type ItemAddress } from './item-lock.js';
import type { ProtocolHost } from './protocol-host.js';
import type { StoredItemRow } from './stored-item-rows.js';

/** The object an action binds, `null` for an action on no object, `undefined` when nothing names it. */
export type LockedObject = ItemAddress['object'];

/** What one write touches: see this module's header. */
export interface TouchedActions {
    /** Never empty: a write that names no action carries one `undefined`. */
    readonly written: readonly LockedObject[];
    readonly replaced: readonly LockedObject[];
}

/** How a door answers which actions its write touches. Asked only when the answer can move the lock. */
export type TouchedActionsReader = () => Promise<TouchedActions>;

/**
 * The lock address's `object` for an item body. `undefined` for every other
 * type, for no body, and for a body whose two readings disagree: the run door
 * reads `objectName`, then `object`, off the body itself, and
 * {@link boundObjectOf} peels a stored envelope first. A body that says one
 * thing to each names no action here.
 */
export function lockedObjectOf(type: string, body: unknown): LockedObject {
    if (type !== 'action' || body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
    const { objectName, object } = body as { objectName?: unknown; object?: unknown };
    const first = [objectName, object].find((owner) => typeof owner === 'string' && owner !== '');
    const plain = first === 'global' || first === '*' ? undefined : first;
    return boundObjectOf(body) === plain ? (plain as string | undefined) ?? null : undefined;
}

/** {@link lockedObjectOf} of a stored row's body; `undefined` for bytes that do not parse. */
export function lockedObjectOfRow(type: string, row: { readonly metadata?: unknown } | null | undefined): LockedObject {
    if (row === null || row === undefined) return undefined;
    try {
        return lockedObjectOf(type, typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata);
    } catch {
        return undefined;
    }
}

/** The package a stored row is bound to, as the two spellings of none read alike. */
const packageOfRow = (row: StoredItemRow): string | null => (row.package_id as string | null | undefined) ?? null;

/** `objects`, or the one unnamed action when there are none. */
const orUnnamed = (objects: readonly LockedObject[]): readonly LockedObject[] => (objects.length > 0 ? objects : [undefined]);

/**
 * {@link lockedObjectOf} of the body a save sends. The package door in front of
 * the lock reads `objectName` alone, so a body that carries the older `object`
 * key passes it as an action on no object, and names no action here.
 */
function sentObjectOf(type: string, item: unknown): LockedObject {
    const { object } = (item ?? {}) as { object?: unknown };
    return object === undefined || object === null || object === '' ? lockedObjectOf(type, item) : undefined;
}

/** What a save touches: its body's action, and the rows a draft or an active save can take the place of. */
export function touchedBySave(type: string, item: unknown, mode: string | undefined, rows: () => Promise<readonly StoredItemRow[]>): TouchedActionsReader {
    return async () => ({
        written: [sentObjectOf(type, item)],
        replaced: (await rows())
            .filter((row) => row.state === 'active' || (mode === 'draft' && row.state === 'draft'))
            .map((row) => lockedObjectOfRow(type, row)),
    });
}

/** What a publish touches: the action of the draft it promotes, and the active rows. */
export function touchedByPublish(type: string, draftPackage: string | null, rows: () => Promise<readonly StoredItemRow[]>): TouchedActionsReader {
    return async () => {
        const stored = await rows();
        return {
            written: orUnnamed(stored
                .filter((row) => row.state === 'draft' && packageOfRow(row) === draftPackage)
                .map((row) => lockedObjectOfRow(type, row))),
            replaced: stored.filter((row) => row.state === 'active').map((row) => lockedObjectOfRow(type, row)),
        };
    };
}

type RowsHost = Pick<ProtocolHost, 'findEnvironmentRows'>;

/** The item's stored rows in `state`, read as the system. */
async function rowsInState(host: RowsHost, type: string, name: string, state: 'active' | 'draft'): Promise<readonly StoredItemRow[]> {
    return (await host.findEnvironmentRows('sys_metadata', { where: { type, name, state }, context: { isSystem: true } })) ?? [];
}

/**
 * What a delete touches: the action of the row of the package it names, and
 * where that package stores none, or none is named, of every row it could
 * reach. Each one's lock binds.
 */
export function touchedByDelete(host: RowsHost, request: {
    readonly type: string; readonly name: string; readonly packageId?: string | null; readonly state?: string;
}): TouchedActionsReader {
    return async () => {
        const rows = await rowsInState(host, request.type, request.name, request.state === 'draft' ? 'draft' : 'active');
        const own = request.packageId ? rows.filter((row) => packageOfRow(row) === request.packageId) : [];
        return { written: orUnnamed((own.length > 0 ? own : rows).map((row) => lockedObjectOfRow(request.type, row))), replaced: [] };
    };
}

/** What a rollback touches: the action of the version it restores, and the active rows. */
export function touchedByRollback(host: RowsHost, request: {
    readonly type: string; readonly name: string; readonly toVersion: number;
}): TouchedActionsReader {
    return async () => {
        const versions = (await host.findEnvironmentRows('sys_metadata_history', {
            where: { type: request.type, name: request.name, version: request.toVersion },
            context: { isSystem: true },
        })) ?? [];
        const active = await rowsInState(host, request.type, request.name, 'active');
        return {
            written: orUnnamed(versions.map((row) => lockedObjectOfRow(request.type, row))),
            replaced: active.map((row) => lockedObjectOfRow(request.type, row)),
        };
    };
}

/** The lock family an artifact declares, as one comparable value. */
function declaredLockOf(artifact: unknown): string {
    const { lock, lockReason, lockDocsUrl, lockSource } = extractProtection(artifact);
    return JSON.stringify([lock, lockReason ?? null, lockDocsUrl ?? null, lockSource ?? null]);
}

/**
 * The artifact layer of a write, given `strict`, the layer of its address with
 * no object: the artifacts of the actions the write touches. `strict` itself,
 * with nothing read, when its actions declare one lock between them, so a name
 * with one action, or a pair locked alike, is answered as before.
 */
export async function artifactLayerOfWrite(
    address: Omit<ItemAddress, 'object'>, strict: readonly unknown[], touched: TouchedActionsReader | undefined,
): Promise<readonly unknown[]> {
    if (address.type !== 'action' || touched === undefined) return strict;
    if (new Set(strict.map(declaredLockOf)).size < 2) return strict;
    const { written, replaced } = await touched();
    const binding = new Set(written.flatMap((object) => resolveArtifactLockLayer({ ...address, object }, () => strict)));
    for (const artifact of strict) {
        if (replaced.some((object) => object !== undefined && lockedObjectOf(address.type, artifact) === object)) binding.add(artifact);
    }
    return strict.filter((artifact) => binding.has(artifact));
}
