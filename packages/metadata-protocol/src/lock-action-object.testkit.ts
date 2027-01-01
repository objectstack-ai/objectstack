// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44622, ADR-0150 D4, ADR-0010 §3.3] The lock family's `object` axis: one
 * package ships two actions of a name, locked differently. Every row is one
 * arrangement of that pair and one write over it, and {@link expectedOf} says
 * which verbs it refuses, written from the rule and not from the code.
 *
 * `protocol.lock-action-object.test.ts` runs the table;
 * `protocol.lock-one-resolution.test.ts` holds the address field to it.
 */

import { evaluateLockForDelete, evaluateLockForWrite, MetadataLockSchema } from '@objectstack/spec/kernel';
import type { ItemAddress } from './item-lock.js';

type Named = ItemAddress['object'];
type Lock = (typeof MetadataLockSchema.options)[number];

export const SHIPPER = 'com.example.pkg';
export const OTHER_SHIPPER = 'com.example.other';
export const ACTION = 'qa_act';
/** An object the package ships no action of the name on. */
const UNSHIPPED = 'qa_z';

/** What an address may name: nothing, no object, either shipped object, one the package ships nothing on. */
export const NAMED_OBJECTS: readonly Named[] = [undefined, null, 'qa_x', 'qa_y', UNSHIPPED];

export interface ActionPairRow {
    /** The two shipped actions' objects, in order of declaration. */
    readonly order: readonly [string | null, string | null];
    readonly locked: string | null;
    readonly lock: Lock;
    readonly written: Named;
    readonly replaced: readonly Named[];
    /** What another installed package ships under the name: nothing, or one action on `qa_x`. */
    readonly other: 'absent' | Lock;
}

export const ACTION_PAIR_TABLE: readonly ActionPairRow[] = ([['qa_x', 'qa_y'], ['qa_x', null]] as const).flatMap((pair) =>
    [pair, [pair[1], pair[0]] as const].flatMap((order) => pair.flatMap((locked) =>
        MetadataLockSchema.options.filter((lock) => lock !== 'none').flatMap((lock) => NAMED_OBJECTS.flatMap((written) =>
            [[], [pair[0]], [pair[1]], [undefined], [UNSHIPPED]].flatMap((replaced) =>
                (['absent', 'none', 'full'] as const).map((other) => ({ order, locked, lock, written, replaced, other }))))))));

export const titleOfPair = (row: ActionPairRow): string => JSON.stringify(row, (_key, value) => (value === undefined ? 'unnamed' : value));

/** One shipped action, as a package's loader registers it. */
export const shippedAction = (object: string | null, lock: Lock = 'none', packageId = SHIPPER): Record<string, unknown> => ({
    name: ACTION, label: `${ACTION} on ${object}`, type: 'script', _packageId: packageId,
    ...(object === null ? {} : { objectName: object }),
    ...(lock === 'none' ? {} : { _lock: lock, _lockReason: `${lock} on ${object}` }),
});

/** The artifacts of a row, the other package's last. */
export const artifactsOfPair = (row: ActionPairRow): Record<string, unknown>[] => [
    ...row.order.map((object) => shippedAction(object, object === row.locked ? row.lock : 'none')),
    ...(row.other === 'absent' ? [] : [shippedAction('qa_x', row.other, OTHER_SHIPPER)]),
];

/**
 * The rule: a write is held to the lock of the action it leaves behind and of
 * the action whose stored row it replaces; one that names no action this
 * package ships is held to both; every other package that ships the name binds
 * as it did.
 */
export function expectedOf(row: ActionPairRow): { readonly save: boolean; readonly delete: boolean } {
    const names = row.written !== undefined && row.order.includes(row.written);
    const bound = row.order.filter((object) => !names || object === row.written || row.replaced.includes(object));
    const locks: Lock[] = [
        ...(bound.includes(row.locked) ? [row.lock] : []),
        ...(row.other === 'absent' ? [] : [row.other]),
    ];
    return {
        save: locks.every((lock) => evaluateLockForWrite(lock) === null),
        delete: locks.every((lock) => evaluateLockForDelete(lock) === null),
    };
}
