// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether what a `map` step hands on holds an item's own `id`, or something made
 * of it, at a place the called flow is not seen to read. Asked of a step that
 * names no object for its items (`handed-on-record-ids.ts`), and by the values,
 * however the step spells it. Two questions, since neither answers for the other:
 *
 *  - IS IT ONE. Text is an item's own `id` where it is the one of any item of the
 *    list. A whole number is one only where it is the `id` of the item that start
 *    is for: a count beside whole-number ids is not taken for another item's.
 *    This also finds an id that reached the input past the items, as in a list of
 *    ids kept before the step.
 *  - IS IT MADE OF ONE. An input that is computed is computed once more with
 *    another id in the place of each. What changes, or cannot be computed then,
 *    is made of an id: `int(item.id)`, `item.id.trim()`.
 */

import { mapPlaces, type FlowRecordRead } from '@objectstack/metadata-core';
import { rowIdOf } from './supplier-record-reads.js';

/** What a `map` step that names no object for its items hands on. */
export interface ItemIds {
    /** What each item of the list holds under `id`. */
    ids: readonly unknown[];
    /** The inputs that are neither written out nor the item's index. */
    inputs: readonly string[];
    /** Those of `inputs` that are not a place in the run's variables as it is. */
    computed: readonly string[];
    /** The value of a computed input for one item, with each value of the run as `view` answers it. Throws where it has none. */
    evaluate(input: string, item: number, view: (value: unknown) => unknown, now: Date): unknown;
}

/** One start of the called flow: its evaluated inputs, and which item it is for. */
export interface ItemStart { params: Record<string, unknown>; item?: number }

/** Whether `test` holds for one of the values in `value` that are no object and no list, at any depth. */
function someLeaf(value: unknown, test: (leaf: unknown) => boolean, within: object[] = []): boolean {
    if (value === null || typeof value !== 'object') return test(value);
    if (within.includes(value)) return false;
    within.push(value);
    let found = false;
    if (Array.isArray(value)) for (let at = 0; at < value.length && !found; at += 1) found = someLeaf(value[at], test, within);
    else for (const key of Object.keys(value)) if ((found = someLeaf((value as Record<string, unknown>)[key], test, within))) break;
    within.pop();
    return found;
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/** Whether an item holds under `id` a value that is no id: neither text nor a whole number, and not empty. */
export const holdsNoId = (id: unknown): boolean => someLeaf(id, (leaf) => !isEmpty(leaf) && rowIdOf(leaf) === undefined);

/** The ids `value`, what an item holds under `id`, names a row by. */
function idsIn(value: unknown): string[] {
    const ids: string[] = [];
    someLeaf(value, (leaf) => {
        const id = rowIdOf(leaf);
        if (id !== undefined) ids.push(id);
        return false;
    });
    return ids;
}

/** The input by which one of `starts` hands on an item's own `id`, or what is made of one, where none of `reads` reads it. */
export function inputWithAnItemId(starts: readonly ItemStart[], { ids, inputs, computed, evaluate }: ItemIds, reads: readonly FlowRecordRead[]): string | undefined {
    const every = new Set(ids.flatMap(idsIn));
    if (every.size === 0) return undefined;
    const now = new Date();
    const other = withOtherIds(every);
    const asIs = (value: unknown): unknown => value;
    return inputs.find((input) => {
        const readHere = reads.filter((read) => read.input === input);
        // The whole input is a record's id, and is asked about as that.
        if (readHere.some(({ path }) => path.length === 0)) return false;
        const unread = (value: unknown): unknown => readHere.reduce((rest, read) => mapPlaces(rest, read.path, () => undefined), value);
        /** Each value handed on, once, with the ids of the items it is handed on for: a whole list is one value. */
        const values = new Map<unknown, Set<string>>();
        for (const { params, item } of starts) {
            const own = values.get(params[input]) ?? values.set(params[input], new Set<string>()).get(params[input])!;
            for (const each of idsIn(item === undefined ? undefined : ids[item])) own.add(each);
        }
        for (const [value, own] of values) {
            const isOne = (leaf: unknown): boolean => {
                const id = rowIdOf(leaf);
                return id !== undefined && (typeof leaf === 'string' ? every : own).has(id);
            };
            if (someLeaf(unread(value), isOne)) return true;
        }
        return computed.includes(input) && starts.some(({ params, item }) => {
            if (item === undefined) return false;
            try {
                const changed = unread(evaluate(input, item, other, now));
                // The value handed on was computed at another moment, so what differs is compared at one.
                return !isSame(unread(params[input]), changed) && !isSame(unread(evaluate(input, item, asIs, now)), changed);
            } catch {
                return true;
            }
        });
    });
}

/** Whether two computed values are the same. What cannot be looked into is not. */
function isSame(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    if (a instanceof Date) return Object.is(a.getTime(), (b as Date).getTime());
    const keys = Object.keys(a);
    if (keys.length === 0 && !Array.isArray(a) && !isPlain(a)) return false;
    return keys.length === Object.keys(b).length
        && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && isSame((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

const isPlain = (value: object): boolean => {
    const proto: unknown = Object.getPrototypeOf(value);
    return proto === null || proto === Object.prototype;
};

/**
 * A run's values with another id in the place of each of `ids`: of the same kind
 * and length, and different in every character. Text is one wherever it stands, a
 * whole number under the key `id`. What holds none is answered as it is.
 */
function withOtherIds(ids: ReadonlySet<string>): (value: unknown) => unknown {
    const seen = new Map<object, unknown>();
    const view = (value: unknown, key?: string): unknown => {
        if (typeof value === 'string') return ids.has(value) ? otherText(value) : value;
        if (key === 'id' && (typeof value === 'number' || typeof value === 'bigint')) return ids.has(String(value)) ? otherNumber(value) : value;
        if (value === null || typeof value !== 'object' || (!Array.isArray(value) && !isPlain(value))) return value;
        if (seen.has(value)) return seen.get(value);
        const copy: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : {};
        seen.set(value, copy);
        let changed = false;
        for (const [name, entry] of Object.entries(value)) {
            const next = view(entry, Array.isArray(value) ? key : name);
            changed ||= next !== entry;
            (copy as Record<string, unknown>)[name] = next;
        }
        if (!changed) seen.set(value, value);
        return changed ? copy : value;
    };
    return (value) => view(value);
}

/** Characters that stand for each other: each is another one's, a digit a digit's and a letter a letter's. */
const KINDS = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const REST = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)).filter((char) => !KINDS.some((kind) => kind.includes(char))).join('');
const NEXT = new Map([...KINDS, REST].flatMap((kind) => Array.from(kind, (char, at): [string, string] => [char, kind[(at + 1) % kind.length]!])));
const otherText = (text: string): string =>
    text.split('').map((char) => NEXT.get(char) ?? String.fromCharCode(char.charCodeAt(0) ^ 1)).join('');

/** Far enough that a part of the number differs too, whatever it is divided by. */
const FAR = 1_000_003;
function otherNumber(value: number | bigint): number | bigint {
    if (typeof value === 'bigint') return value + BigInt(FAR);
    return value > Number.MAX_SAFE_INTEGER - FAR ? value - FAR : value + FAR;
}
