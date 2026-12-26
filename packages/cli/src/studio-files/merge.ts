// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a publish writes into a definition file: the file as its author wrote it,
 * with the change the draft makes to what the server served.
 *
 * The server never serves a file as written: it adds defaults, system fields and
 * its own `_` keys, and a draft is edited from what was served. Writing the
 * draft itself would put all of that into the author's file, so a key is
 * written only where the draft differs from what was served.
 */

import { sameLiteral, type Literal } from './literal-source.js';

type Obj = { [key: string]: Literal };

const isObj = (value: unknown): value is Obj => value !== null && typeof value === 'object' && !Array.isArray(value);
const has = (value: Obj, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined;

/** `value` without the keys the platform keeps for itself (`_packageId`, `_diagnostics`, …) at any depth. */
export function withoutPlatformKeys(value: unknown): Literal {
  if (Array.isArray(value)) return value.map(withoutPlatformKeys);
  if (!isObj(value)) return value as Literal;
  return Object.fromEntries(
    Object.entries(value).filter(([key, v]) => !key.startsWith('_') && v !== undefined).map(([key, v]) => [key, withoutPlatformKeys(v)]),
  );
}

/** The key that names the elements of these lists, when one does: the element an edit is about is then found by name, not by place. */
function namingKey(...lists: Literal[][]): string | undefined {
  return ['name', 'id', 'value', 'field'].find((key) => lists.every((list) => {
    const names = list.map((element) => (isObj(element) ? element[key] : undefined));
    return names.every((name) => typeof name === 'string') && new Set(names).size === names.length;
  }));
}

/** The maps whose key order people see: an object's fields are listed in it. */
const ORDERED_MAPS: ReadonlySet<string> = new Set(['fields']);

const keysIn = (value: Obj, other: Obj): string[] => Object.keys(value).filter((key) => has(value, key) && has(other, key));

/** Did the draft move keys the server served? Only the keys both hold can say. */
const reordered = (served: Obj, draft: Obj): boolean => {
  const before = keysIn(served, draft);
  return keysIn(draft, served).some((key, i) => key !== before[i]);
};

/** {@link mergeAuthored} for the value of one key, whose name says whether its own keys have an order. */
function mergeKey(key: string, authored: Literal, served: Literal | undefined, draft: Literal): Literal {
  const merged = mergeAuthored(authored, served, draft);
  if (!ORDERED_MAPS.has(key) || !isObj(merged) || !isObj(served) || !isObj(draft) || !reordered(served, draft)) return merged;
  const at = (name: string): number => {
    const index = Object.keys(draft).indexOf(name);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => at(a) - at(b)));
}

/** `authored` with the change from `served` to `draft` made to it. */
export function mergeAuthored(authored: Literal | undefined, served: Literal | undefined, draft: Literal): Literal {
  if (authored === undefined) return draft;
  if (served === undefined) return sameLiteral(authored, draft) ? authored : draft;
  const moved = isObj(served) && isObj(draft)
    && [...ORDERED_MAPS].some((key) => isObj(served[key]) && isObj(draft[key]) && reordered(served[key], draft[key]));
  if (!moved && sameLiteral(served, draft)) return authored;
  if (isObj(authored) && isObj(served) && isObj(draft)) {
    const out: Obj = {};
    for (const [key, value] of Object.entries(authored)) {
      if (has(draft, key)) out[key] = mergeKey(key, value, has(served, key) ? served[key] : undefined, draft[key]!);
      // Gone from the draft: removed by it, unless the server never served it.
      else if (!has(served, key)) out[key] = value;
    }
    for (const [key, value] of Object.entries(draft)) {
      if (has(authored, key) || (has(served, key) && sameLiteral(served[key], value))) continue;
      out[key] = has(served, key) && isObj(value) && isObj(served[key]) ? changedOnly(served[key], value) : value;
    }
    return out;
  }
  if (Array.isArray(authored) && Array.isArray(served) && Array.isArray(draft)) {
    const key = namingKey(authored, served, draft);
    if (key === undefined) return draft;
    const byName = (list: Literal[], name: Literal): Literal | undefined => list.find((element) => (element as Obj)[key] === name);
    return draft.flatMap((element) => {
      const name = (element as Obj)[key]!;
      const was = byName(served, name);
      const written = byName(authored, name);
      // Served beside the author's own elements and left as served: the platform's.
      if (written === undefined && was !== undefined && sameLiteral(was, element)) return [];
      return [mergeAuthored(written, was, element)];
    });
  }
  return draft;
}

/** What `draft` changes of `served`, for a part the author's file says nothing about. */
function changedOnly(served: Obj, draft: Obj): Obj {
  return Object.fromEntries(
    Object.entries(draft)
      .filter(([key, value]) => !(has(served, key) && sameLiteral(served[key], value)))
      .map(([key, value]) => [key, has(served, key) && isObj(value) && isObj(served[key]) ? changedOnly(served[key], value) : value]),
  );
}
