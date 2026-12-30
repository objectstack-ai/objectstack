// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether what a `map` step hands on holds an item's own `id` at a place the
 * called flow is not seen to read. Asked by the value, however the step spells
 * it, of a step that names no object for its items (`handed-on-record-ids.ts`).
 *
 *  - Text is an item's own `id` where it is the one of any item of the list.
 *  - A whole number is one only where it is the `id` of the item that start is
 *    for: a count beside whole-number ids is not taken for another item's.
 */

import { mapPlaces, type FlowRecordRead } from '@objectstack/metadata-core';
import { rowIdOf } from './supplier-record-reads.js';

/** The values in `value` that are no object and no list, at any depth. */
function* leavesOf(value: unknown, within: readonly object[] = []): Generator<unknown> {
    if (value === null || typeof value !== 'object') yield value;
    else if (!within.includes(value)) for (const entry of Object.values(value)) yield* leavesOf(entry, [...within, value]);
}

/** The ids `value`, what an item holds under `id`, names a row by. */
const idsIn = (value: unknown): string[] => Array.from(leavesOf(value), rowIdOf).filter((id) => id !== undefined);

/** One start of the called flow: its evaluated inputs, and what its item holds under `id`. */
export interface ItemStart { params: Record<string, unknown>; id?: unknown }

/**
 * Whether one of `starts` hands on, in one of `inputs`, an own `id` of an item
 * of the list where none of `reads` reads it. `listIds` is what every item of
 * the list holds under `id`.
 */
export function handsOnAnItemId(starts: readonly ItemStart[], inputs: readonly string[], listIds: readonly unknown[], reads: readonly FlowRecordRead[]): boolean {
    const every = new Set(listIds.flatMap(idsIn));
    if (every.size === 0) return false;
    return inputs.some((input) => {
        /** Each value handed on, once, with the ids of the items it is handed on for: a whole list is one value. */
        const values = new Map<unknown, Set<string>>();
        for (const { params, id } of starts) {
            const own = values.get(params[input]) ?? values.set(params[input], new Set<string>()).get(params[input])!;
            for (const each of idsIn(id)) own.add(each);
        }
        const readHere = reads.filter((read) => read.input === input);
        return Array.from(values).some(([value, own]) => {
            const unread = readHere.reduce((rest, read) => mapPlaces(rest, read.path, () => undefined), value);
            return Array.from(leavesOf(unread)).some((leaf) => {
                const id = rowIdOf(leaf);
                return id !== undefined && (typeof leaf === 'string' ? every : own).has(id);
            });
        });
    });
}
