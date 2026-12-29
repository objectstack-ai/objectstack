// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One read scope, stated once in a statement.
 *
 * A read can reach the driver with the same scope ANDed into its `where` more
 * than once, on purpose:
 *
 *  - an analytics query carries the scope the analytics service read from the
 *    security service, and the context it runs under, from which the security
 *    middleware ANDs the same scope again (two belts, so that a path that
 *    forgets one is still scoped);
 *  - a delegated read of a `controlled_by_parent` object carries the leaf over
 *    the master once for the agent and once for the person it acts for, and the
 *    engine composes both with the one delegated context.
 *
 * The rows are right either way, but each copy is one more subquery, and SQLite
 * builds each uncorrelated `IN (SELECT …)` in full: every readable id of the
 * parent, once per copy. So the engine keeps the first copy and leaves the
 * repeats out, on the final `where`, after every belt has written its own.
 *
 * ## Why it can never widen a read
 *
 * `P AND P` is `P`, for a row where `P` is NULL too. What is left out is only
 * ever a whole condition of the outermost AND that is EQUAL to one that stays:
 *
 *  - compared after the composition, so a composed leaf is compared with the
 *    scope inside it. The object, the reader's id, the sharing depth, the units
 *    and every other value of the two copies are part of the comparison, and a
 *    difference in any of them keeps both. ⛔ Never compare before it: two
 *    uncomposed leaves name an object and no reader;
 *  - by type and value, never by text: `1` is not `'1'`. A value this module
 *    does not know (a class instance, a nesting past {@link MAX_DEPTH}) equals
 *    nothing but itself;
 *  - never under an `$or` or a `$not`, whose conditions are left as they stand.
 *
 * Only a condition that carries a subquery (a composed `ReadableIds` leaf or a
 * fixed-read leaf, anywhere in it) is looked at. No request can write either,
 * and a plain comparison costs nothing to state twice, so a read without them
 * hands the driver the `where` it always did, by reference.
 */

import {
  FILTER_SUBTREE_PROVENANCE, filterSubtreeProvenanceOf, isComposedReadableIds, isFixedReadLeaf, markFilterSubtreeProvenance,
} from '@objectstack/spec/data';

/** The deepest nesting compared. Past it two conditions are not equal, so both stay. */
const MAX_DEPTH = 64;

/** `where` with every repeated subquery-carrying condition of its outermost AND left out; `where` itself when none repeats. */
export function foldRepeatedScopeConditions<T>(where: T): T {
  const kept: unknown[] = [];
  const fold = (node: unknown, depth: number): unknown => {
    const conditions = pureAnd(node);
    if (conditions === undefined || depth > MAX_DEPTH) {
      if (!carriesSubquery(node, 0)) return node;
      if (kept.some((earlier) => sameCondition(earlier, node, 0))) return REPEATED;
      kept.push(node);
      return node;
    }
    const folded = conditions.map((condition) => fold(condition, depth + 1));
    if (folded.every((condition, i) => condition === conditions[i])) return node;
    const rest = folded.filter((condition) => condition !== REPEATED);
    // An AND of nothing but repeats is a repeat, never an empty `$and`.
    if (rest.length === 0) return REPEATED;
    const mark = filterSubtreeProvenanceOf(node);
    const out = { $and: rest };
    return mark === null ? out : markFilterSubtreeProvenance(out, mark);
  };
  // The root cannot be a repeat: the first copy is always kept.
  return fold(where, 0) as T;
}

/** What {@link foldRepeatedScopeConditions} puts in the place of a repeat until its AND is rebuilt. */
const REPEATED = Symbol('repeated scope condition');

/** The conditions of a `{ $and: […] }` node that holds nothing else, or `undefined`. */
function pureAnd(node: unknown): readonly unknown[] | undefined {
  if (!isPlainObject(node)) return undefined;
  const keys = Object.keys(node);
  return keys.length === 1 && keys[0] === '$and' && Array.isArray(node.$and) ? node.$and : undefined;
}

/** Does `node` hold a value a driver compiles to a subquery, at any depth compared? */
function carriesSubquery(node: unknown, depth: number): boolean {
  if (depth > MAX_DEPTH || node === null || typeof node !== 'object') return false;
  if (isComposedReadableIds(node) || isFixedReadLeaf(node)) return true;
  if (Array.isArray(node)) return node.some((item) => carriesSubquery(item, depth + 1));
  return isPlainObject(node) && Object.keys(node).some((key) => carriesSubquery(node[key], depth + 1));
}

/** Are the two one condition, value for value? See the module header for what never is. */
function sameCondition(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (depth > MAX_DEPTH || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((item, i) => sameCondition(item, b[i], depth + 1));
  }
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  // A leaf's inputs are its own enumerable keys; its brand is a symbol.
  const [brandsA, brandsB] = [brandsOf(a), brandsOf(b)];
  if (brandsA.length !== brandsB.length || !brandsA.every((brand) => brandsB.includes(brand))) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameCondition(a[key], b[key], depth + 1));
}

/** The symbol keys of `node`, but for the mark of who wrote it, which changes no row. */
function brandsOf(node: object): symbol[] {
  return Object.getOwnPropertySymbols(node).filter((symbol) => symbol !== FILTER_SUBTREE_PROVENANCE);
}

function isPlainObject(node: unknown): node is Record<string, unknown> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return false;
  const proto = Object.getPrototypeOf(node);
  return proto === Object.prototype || proto === null;
}
