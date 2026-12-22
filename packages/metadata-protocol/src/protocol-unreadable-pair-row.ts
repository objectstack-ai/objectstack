// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D4.7] AN UNREADABLE PAIR ROW IS UNREADABLE AT EVERY DOOR, NOT
 * ONLY AT BOOT. A stored adjustment row of an app's paired `.custom` package
 * (`object_extension`, `position_extension`, `permission_extension`) whose
 * body cannot be read is served closed at boot hydration, and the boot log
 * tells the administrator to repair or delete it. The doors that read the
 * row's body must then let them: a body that cannot be read is named as
 * unreadable, never a store failure (503) and never a parser's message
 * (500), and never read as "no adjustment" either.
 *
 * This module is the one reading those doors share:
 *
 *  - {@link readStoredPairRowBody}: whether a stored pair row's body can be
 *    read far enough to say what it adjusts, the reason when it cannot (the
 *    boot's own reasons: it does not parse, it is not an object, it names no
 *    target);
 *  - {@link unreadablePairRowItem}: what the list and item reads serve for
 *    such a row: its target (`extend`, the row's name) and a `_diagnostics`
 *    verdict that names the row unreadable and the door that repairs it. No
 *    key of the stored body is served, so no reader takes a value from it;
 *  - {@link isUnreadablePairRowItem}: whether a served entry is that stand-in
 *    (by identity, a module-private `WeakSet`, as the Setup doors' passes);
 *  - {@link serveUnreadablePairRowClosed}: the read-side hydration of such a
 *    row, the boot's closed serving for its type: the object `private`, the
 *    position distributing no set, the permission set granting nothing. The
 *    list read hydrates the registry from every row it reads, and a read and
 *    the boot must never register the same row differently.
 *
 * Which doors read it: the list read (`storedOverlayEntries` and its
 * hydration), the item read (`readMetaItem`), the `_lock` gate a delete asks
 * (`strictestRowLockDocument`: a body that does not parse declares no lock,
 * one that parses keeps the lock it declares), the generic doors' Setup-only
 * judges, the repository (its item and its no-op check), and the Setup object
 * default-visibility write (an unreadable published row is replaced, or
 * deleted for the app's value).
 */

import {
    serveUnreadableStoredObjectExtension,
    unreadableStoredObjectExtensionReason,
    type ObjectExtensionRegistry,
} from './protocol-object-extension-item.js';
import {
    serveUnreadableStoredPositionExtension,
    unreadableStoredPositionExtensionReason,
    type PositionExtensionRegistry,
} from './protocol-position-extension-item.js';
import {
    serveUnreadableStoredPermissionExtension,
    unreadablePermissionExtensionNames,
    unreadableStoredPermissionExtensionReason,
    type PermissionExtensionRegistry,
    type UnreadablePermissionExtensionNames,
} from './protocol-permission-extension-item.js';
import { bodyDoesNotParseReason, unreadableStoredBodyReason } from './unreadable-pair-row-body.js';

export { isPairAdjustmentType } from './unreadable-pair-row-body.js';

const OBJECT_EXTENSION_TYPE = 'object_extension';
const POSITION_EXTENSION_TYPE = 'position_extension';
const PERMISSION_EXTENSION_TYPE = 'permission_extension';

/** A stored pair row's body as read: the body, or why it cannot be read. */
export type StoredPairRowReading =
    | { readonly readable: true; readonly body: unknown }
    | {
        readonly readable: false;
        readonly reason: string;
        /** A `permission_extension` body's field and tab names, when they can still be read ({@link unreadablePermissionExtensionNames}). */
        readonly names?: UnreadablePermissionExtensionNames;
    };

/**
 * Read a stored pair row's body (`metadata`: the column, a string or an
 * object): the body when it can be read far enough to say what it adjusts,
 * the reason when it cannot. A body that names its target is readable here
 * even when the type's schema refuses it: the boot registers such a row as
 * stored and the security catalog reads it as unreadable there (D4.7), so
 * the doors serve it as stored too.
 */
export function readStoredPairRowBody(type: string, metadata: unknown): StoredPairRowReading {
    let body: unknown;
    try {
        body = typeof metadata === 'string' ? JSON.parse(metadata) : metadata;
    } catch (err) {
        return { readable: false, reason: bodyDoesNotParseReason(err) };
    }
    // A body the repository already holds as unreadable (its bytes did not parse).
    const held = unreadableStoredBodyReason(body);
    if (held !== undefined) return { readable: false, reason: held };
    const reason = type === OBJECT_EXTENSION_TYPE ? unreadableStoredObjectExtensionReason(body)
        : type === POSITION_EXTENSION_TYPE ? unreadableStoredPositionExtensionReason(body)
            : type === PERMISSION_EXTENSION_TYPE ? unreadableStoredPermissionExtensionReason(body)
                : undefined;
    if (reason === undefined) return { readable: true, body };
    const names = type === PERMISSION_EXTENSION_TYPE ? unreadablePermissionExtensionNames(body) : undefined;
    return { readable: false, reason, ...(names ? { names } : {}) };
}

/** The door that repairs each type's row, as the sentence names it. */
function repairDoor(type: string, name: string, packageId: string | undefined): string {
    const pkg = packageId ? ` naming package '${packageId}'` : '';
    switch (type) {
        case OBJECT_EXTENSION_TYPE:
            return 'Set the object\'s default visibility again in Setup → Access overview, which replaces the row, or delete '
                + `the row (DELETE /api/v1/meta/${OBJECT_EXTENSION_TYPE}/${name}${pkg}), which serves the app's value again.`;
        case POSITION_EXTENSION_TYPE:
            return 'Adjust the position again in Setup → Positions, which replaces the row, or restore the app\'s default '
                + 'there, which deletes it. Only that page writes the row.';
        default:
            return 'Adjust the permission set again in Setup → Permission sets, which replaces the row, or restore the '
                + 'app\'s default there, which deletes it. Only that page writes the row.';
    }
}

/** What each type's unreadable row serves until it is repaired or deleted (D4.7). */
function closedValue(type: string): string {
    switch (type) {
        case OBJECT_EXTENSION_TYPE: return 'the object is served `private`';
        case POSITION_EXTENSION_TYPE: return 'the position distributes no permission set, the app\'s own included';
        default: return 'the permission set grants nothing';
    }
}

/** The stand-ins {@link unreadablePairRowItem} made, asked by identity, each with its reason and the names read beside it. */
const UNREADABLE_ITEMS = new WeakMap<object, { readonly reason: string; readonly names?: UnreadablePermissionExtensionNames }>();

/**
 * The item the list and item reads serve for a stored pair row whose body
 * cannot be read: the row's target and a `_diagnostics` verdict naming it
 * unreadable, why, what is served meanwhile, and the door that repairs it.
 * Nothing of the stored body is served. The caller states the row's package
 * as it does for any stored row (`withRowBinding`) and then marks the bound
 * copy ({@link markUnreadablePairRowItem}).
 */
export function unreadablePairRowItem(type: string, name: string, packageId: string | undefined, reason: string): Record<string, unknown> {
    const message = `The stored ${type} row '${name}'${packageId ? ` of package '${packageId}'` : ''} cannot be read: ${reason}. `
        + `Until it is repaired or deleted ${closedValue(type)} (ADR-0168 D4.7), never the app's value. ${repairDoor(type, name, packageId)}`;
    return markUnreadablePairRowItem({
        extend: name,
        _diagnostics: { valid: false, errors: [{ path: '', message, code: 'unreadable_body' }] },
    }, reason);
}

/** Mark `item` (an {@link unreadablePairRowItem} or a bound copy of one) as the stand-in, with its reason and the names read beside it; returns it. */
export function markUnreadablePairRowItem<T>(item: T, reason: string, names?: UnreadablePermissionExtensionNames): T {
    if (typeof item === 'object' && item !== null) UNREADABLE_ITEMS.set(item, { reason, ...(names ? { names } : {}) });
    return item;
}

/** Whether `item` is a stand-in {@link unreadablePairRowItem} made (or a marked copy of one). */
export function isUnreadablePairRowItem(item: unknown): boolean {
    return typeof item === 'object' && item !== null && UNREADABLE_ITEMS.has(item);
}

/** Why the stand-in `item` stands in for a row that cannot be read (`''` for any other item). */
export function unreadablePairRowReason(item: unknown): string {
    return typeof item === 'object' && item !== null ? UNREADABLE_ITEMS.get(item)?.reason ?? '' : '';
}

/** The field and tab names the row the stand-in `item` stands in for still carries, `undefined` when they were not read. */
export function unreadablePairRowNames(item: unknown): UnreadablePermissionExtensionNames | undefined {
    return typeof item === 'object' && item !== null ? UNREADABLE_ITEMS.get(item)?.names : undefined;
}

/** The registry the closed serving writes to: the union of the three types' registries. */
export type UnreadablePairRowRegistry = ObjectExtensionRegistry & PositionExtensionRegistry & PermissionExtensionRegistry;

/**
 * Serve a stored pair row whose body cannot be read CLOSED in `registry`, as
 * the boot serves it: an object extension of a `.custom` package as the
 * pair's unreadable difference (the object `private`), a position extension
 * as the position's unreadable row (no set), a permission extension as the
 * set's unreadable row (nothing granted, `names` kept closed). Which target it may close is the
 * fold's and the catalog's to judge, as at boot. Never the app's value.
 *
 * @returns whether a closed row was registered.
 */
export function serveUnreadablePairRowClosed(
    registry: Partial<UnreadablePairRowRegistry> | undefined,
    type: string,
    name: string,
    packageId: string | undefined,
    reason: string,
    names?: UnreadablePermissionExtensionNames,
): boolean {
    if (!registry || packageId === undefined || packageId === '') return false;
    switch (type) {
        case OBJECT_EXTENSION_TYPE:
            return serveUnreadableStoredObjectExtension(registry as ObjectExtensionRegistry, name, packageId, reason)?.closed === true;
        case POSITION_EXTENSION_TYPE:
            return serveUnreadableStoredPositionExtension(registry as PositionExtensionRegistry, undefined, name, packageId, reason).closed;
        case PERMISSION_EXTENSION_TYPE:
            return serveUnreadableStoredPermissionExtension(registry as PermissionExtensionRegistry, name, packageId, reason, names).closed;
        default:
            return false;
    }
}
