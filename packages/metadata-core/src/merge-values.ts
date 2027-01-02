// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6] Two versions of one definition put together by what they say.
 *
 * A merge of texts takes neighbouring lines for one place: a field added below
 * a field whose label was changed is a conflict to git, though each side
 * changed a value of its own. Here a place is a value, so only what both sides
 * changed, or what cannot be said to be apart, is a conflict.
 *
 * `os pull` and `os sync` put the files and the environment together with it,
 * and Studio an edit and what went live since the editor was opened.
 */

type Path = ReadonlyArray<string | number>;
type Entries = ReadonlyMap<string, unknown>;

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

const sortedKeys = (_key: string, v: unknown): unknown => (isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);

/** A value as text, which is the same for the same value, whatever order its keys are written in. */
export const valueText = (value: unknown): string | undefined => JSON.stringify(value, sortedKeys);

/** Whether two values are the same, whatever order their keys are written in. */
export const sameValue = (a: unknown, b: unknown): boolean => valueText(a) === valueText(b);

/** The maps whose order people see: an object's fields, and the list views of an object. */
export const ORDERED_MAPS: ReadonlySet<string> = new Set(['fields', 'listViews']);

/** Whether the order of the keys counts in the record at `path` of a definition. */
export const isOrderedMap = (path: ReadonlyArray<string | number>): boolean => path.length === 1 && ORDERED_MAPS.has(String(path[0]));

/** The keys that say what the others beside them mean: with one of them changed, the record is another thing. */
const DECIDING_KEYS = ['type', 'kind', 'language', 'operator', 'reference'];

const CONFLICT = Symbol('conflict');

/** The side whose version a conflict takes. */
export type Side = 'ours' | 'theirs';

/**
 * `ours` with what `theirs` changed since `base`, or null when both changed
 * one value, both put one list or the same fields in another order, or one
 * side made another thing of what the other side changed. With a `taken` side
 * each of those places is as that side has it, and the result is never null.
 */
export function mergeValues(base: Record<string, unknown>, ours: Record<string, unknown>, theirs: Record<string, unknown>): Record<string, unknown> | null;
export function mergeValues(base: Record<string, unknown>, ours: Record<string, unknown>, theirs: Record<string, unknown>, taken: Side): Record<string, unknown>;
export function mergeValues(base: Record<string, unknown>, ours: Record<string, unknown>, theirs: Record<string, unknown>, taken?: Side): Record<string, unknown> | null {
  const merged = merge(base, ours, theirs, [], taken);
  return merged === CONFLICT ? null : (merged as Record<string, unknown>);
}

/** Whether two values are the same, with the order of the keys where it is part of the value. */
const same = (a: unknown, b: unknown, path: Path): boolean => sameValue(a, b) && (!isOrderedMap(path) || sameOrder(a, b));
const sameOrder = (a: unknown, b: unknown): boolean => !isRecord(a) || !isRecord(b) || Object.keys(a).join('\n') === Object.keys(b).join('\n');

function merge(base: unknown, ours: unknown, theirs: unknown, path: Path, taken: Side | undefined): unknown {
  // What both sides made is put together key by key too.
  if ((base === undefined || isRecord(base)) && isRecord(ours) && isRecord(theirs)) {
    const merged = mergeEntries(new Map(Object.entries(base ?? {})), new Map(Object.entries(ours)), new Map(Object.entries(theirs)), path, isOrderedMap(path) ? 'map' : 'record', taken);
    return merged === CONFLICT ? CONFLICT : Object.fromEntries(merged);
  }
  if (same(ours, theirs, path) || same(base, theirs, path)) return ours;
  if (same(base, ours, path)) return theirs;
  const lists = [base, ours, theirs].map(namedElements);
  const merged = lists.includes(undefined) ? CONFLICT : mergeEntries(...(lists as [Entries, Entries, Entries]), path, 'list', taken);
  if (merged !== CONFLICT) return [...merged.values()];
  return taken === undefined ? CONFLICT : taken === 'ours' ? ours : theirs;
}

/**
 * `map` is one whose order counts and whose entries stand on their own, as
 * fields and list views do: each side may add to it. In a `list` the order says
 * more, such as what is sorted by first, so only one side may add, take away or move.
 */
function mergeEntries(base: Entries, ours: Entries, theirs: Entries, path: Path, kind: 'record' | 'map' | 'list', taken: Side | undefined): Entries | typeof CONFLICT {
  const changed = (side: Entries): string[] => [...new Set([...base.keys(), ...side.keys()])].filter((key) => base.has(key) !== side.has(key) || !same(base.get(key), side.get(key), [...path, key]));
  const [here, there] = [changed(ours), changed(theirs)];
  const whole = taken && { ours, theirs }[taken];
  if (kind === 'record' && here.length > 0 && there.length > 0 && [...here, ...there].some((key) => DECIDING_KEYS.includes(key) && !same(ours.get(key), theirs.get(key), [...path, key]))) return whole ?? CONFLICT;

  const out = new Map<string, unknown>();
  for (const key of new Set([...ours.keys(), ...theirs.keys()])) {
    const [was, mine, other] = [base, ours, theirs].map((side) => side.has(key));
    if (mine && other) {
      const value = merge(base.get(key), ours.get(key), theirs.get(key), [...path, key], taken);
      if (value === CONFLICT) return CONFLICT;
      out.set(key, value);
    } else if (!was) out.set(key, (mine ? ours : theirs).get(key));
    // Gone on one side: gone, unless the other side changed it.
    else if ((mine ? here : there).includes(key)) {
      if (!whole) return CONFLICT;
      if (whole.has(key)) out.set(key, whole.get(key));
    }
  }
  if (kind === 'record') return out;

  const order = mergeOrder(out, [...base.keys()], [...ours.keys()], [...theirs.keys()], kind, taken);
  // Of a list whose entries both sides moved, added or took away, no part stands on its own.
  return order === CONFLICT ? whole ?? CONFLICT : new Map(order.map((key) => [key, out.get(key)]));
}

/** The keys of `kept` in the order of the side that moved some, each that only the other side has behind the one it follows there. */
function mergeOrder(kept: Entries, base: string[], ours: string[], theirs: string[], kind: 'map' | 'list', taken: Side | undefined): string[] | typeof CONFLICT {
  const equal = (a: string[], b: string[]): boolean => a.join('\n') === b.join('\n');
  const moved = (side: string[]): boolean => !equal(base.filter((key) => side.includes(key)), side.filter((key) => base.includes(key)));
  const both = !equal(ours, theirs) && (kind === 'list' ? !equal(base, ours) && !equal(base, theirs) : moved(ours) && moved(theirs));
  if (both && (kind === 'list' || !taken)) return CONFLICT;
  const [frame, other] = (both ? taken === 'theirs' : moved(theirs)) ? [theirs, ours] : [ours, theirs];
  const out = frame.filter((key) => kept.has(key));
  for (const [i, key] of other.entries()) {
    if (!kept.has(key) || out.includes(key)) continue;
    const before = other.slice(0, i).reverse().find((k) => out.includes(k));
    let at = before === undefined ? 0 : out.indexOf(before) + 1;
    // Behind what this side added there itself.
    while (at < out.length && !base.includes(out[at]!) && !other.includes(out[at]!)) at++;
    out.splice(at, 0, key);
  }
  return out;
}

/** A list as a map by what names its elements, or nothing when no key names each of them once. */
function namedElements(list: unknown): Entries | undefined {
  if (!Array.isArray(list) || !list.every(isRecord)) return undefined;
  for (const by of ['id', 'name', 'field', 'value']) {
    const named = new Map(list.map((el) => [el[by], el] as const));
    if (named.size === list.length && [...named.keys()].every((name) => typeof name === 'string')) return new Map([...named].map(([name, el]) => [`${by}:${String(name)}`, el]));
  }
  return undefined;
}
