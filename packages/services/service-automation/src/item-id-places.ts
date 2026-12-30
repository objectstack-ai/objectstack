// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a `map` step's inputs carry an item's own `id`: by the item's name, by
 * the item's place in the list the step walks, or with the item or that list
 * handed on whole. Asked of a step that names no object for its items
 * (`handed-on-record-ids.ts`).
 */

import { placeOfSlot, type FlowValuePath } from '@objectstack/metadata-core';

/** A place in the inputs: the input, and where in its value. */
export interface Spot { input: string; path: FlowValuePath }

/** The names a `map` step binds, the list it walks, and its inputs as authored. */
export interface ItemStep { item: string; index?: string; collection: unknown; input: Record<string, unknown> | undefined }

/** A text of a CEL source that is no member's key. */
const PLAIN_TEXT = /(?<![\w)\]]\s*\[\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
const withoutTexts = (source: string): string => source.replace(PLAIN_TEXT, '""');

const escaped = (name: string): string => name.replace(/[^\w]/g, '\\$&');
/** A variable, bare or through `vars`, whatever the spelling. */
const variable = (name: string): string =>
    `(?:(?<![\\w.$"'])(?:vars\\s*\\.\\s*)?${escaped(name)}(?![\\w$"'])|(?<![\\w.$])vars\\s*\\[\\s*(?:"${escaped(name)}"|'${escaped(name)}')\\s*\\])`;
const member = (part: string | null): string =>
    (part === null || /^\d+$/.test(part) ? '\\s*\\[[^\\]]*\\]' : `\\s*(?:\\.\\s*${escaped(part)}(?![\\w$])|\\[\\s*(?:"${escaped(part)}"|'${escaped(part)}')\\s*\\])`);
/** Nothing further is taken from the value but by a function of it. */
const WHOLE = '(?!\\s*\\[|\\s*\\.\\s*\\w+(?!\\s*\\(|\\w))';

/**
 * A source that names the list at `place`, or whatever holds it, whole. How
 * long a list is says nothing of its items.
 */
function namesList([name, ...rest]: FlowValuePath): RegExp {
    const further = rest.reduceRight<string>((next, part) => `(?:${WHOLE}|${member(part)}${next})`, '(?!\\s*\\.\\s*size\\s*\\(\\s*\\))');
    return new RegExp(`(?<!(?<![\\w.])size\\s*\\(\\s*)${variable(name!)}${further}`);
}

/** The places a collection's source reads: each a name and its members, without the function called on it. */
function placesIn(collection: unknown): FlowValuePath[] {
    const { source } = (collection ?? {}) as { source?: unknown };
    if (typeof source !== 'string') return [];
    const whole = placeOfSlot(collection);
    if (whole) return [whole];
    const chains = withoutTexts(source).matchAll(/(?<![\w.$"'\])])[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*|\s*\[\s*(?:\d+|\w+|"[^"\\]*"|'[^'\\]*')\s*\])*(\s*\()?/g);
    return Array.from(chains).flatMap(([text, called]) => {
        const names = called === undefined ? text : text.slice(0, -called.length).replace(/\.?\s*[A-Za-z_]\w*\s*$/, '');
        const place = placeOfSlot({ dialect: 'cel', source: names.replace(/\s+/g, '') });
        return place && !['true', 'false', 'null', 'in'].includes(place[0]!) ? [place] : [];
    });
}

/** What of an item `rest` takes: its `id`, the item whole, or neither. */
const ofItem = (name: string, rest: FlowValuePath): Spot[] =>
    (rest.length === 0 ? [{ input: name, path: ['id'] }] : rest.length === 1 && rest[0] === 'id' ? [{ input: name, path: [] }] : []);
const startsWith = (place: FlowValuePath, start: FlowValuePath): boolean =>
    start.length <= place.length && start.every((part, at) => part === place[at]);
const isIndex = (part: string | null | undefined): boolean => part === null || (part !== undefined && /^\d+$/.test(part));

/**
 * Where the step's inputs carry an item's own `id`; `null` for an input that is
 * computed from it, or that holds the whole list, which no read of the called
 * flow can be matched to.
 */
export function placesOfItemId({ item, index, collection, input }: ItemStep): Array<Spot | null> {
    const lists = placesIn(collection);
    // The item by its name, or by its place in a list; then its `id`, or nothing: the item whole.
    const byIndex = index ? `|\\[\\s*${variable(index)}\\s*\\]` : '';
    const carriesId = new RegExp(`(?:${variable(item)}${byIndex})\\s*(?:\\.\\s*id(?![\\w$])|\\[\\s*(?:"id"|'id')\\s*\\]|${WHOLE})`);
    const inList = lists.map(namesList);
    return Object.entries(input ?? {}).flatMap(([name, slot]): Array<Spot | null> => {
        const { source } = (slot ?? {}) as { source?: unknown };
        if (typeof source !== 'string') return [];
        const place = placeOfSlot(slot);
        if (place) {
            if (place[0] === item) return ofItem(name, place.slice(1));
            const list = lists.find((each) => startsWith(place, each) && isIndex(place[each.length]));
            if (list) return ofItem(name, place.slice(list.length + 1));
        }
        const text = withoutTexts(source);
        if (place && carriesId.test(text)) return ofItem(name, place[place.length - 1] === 'id' ? ['id'] : []);
        return carriesId.test(text) || inList.some((names) => names.test(text)) ? [null] : [];
    });
}
