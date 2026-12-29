/**
 * ObjectUI — fields a disabled package withholds
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { isViewFilterFieldReference } from '@objectstack/spec/browser-safe';
import { toFilterNodeSafely, type FilterNode } from './filter-converter.js';

/**
 * objectstack#34901 — the fields a DISABLED package contributes to an object it
 * extends.
 *
 * A package can add fields to another package's object (`objectExtensions`).
 * While that package is disabled the platform leaves those fields out of the
 * served object, and the data door judges every `$select`, `$filter`,
 * `$orderby`, `$searchFields` and `groupBy` name against the served object: a
 * name it does not know is refused with `400 INVALID_FIELD`, and with it the
 * whole list. The owner's views are not rewritten by a disable, so a view
 * column on such a field used to fail the list for everyone.
 *
 * The served object read now says which names are withheld, under the
 * top-level read decoration `_withheldFields` (`{ [field]: { packageId } }`,
 * `METADATA_READ_DECORATIONS` in `@objectstack/spec`). It is stamped on the
 * served face only, stripped by the save door, and absent when nothing is
 * withheld. The list readers leave a withheld name out of every request and
 * hide its column by derivation, never by writing the view or the user's list
 * preferences, so re-enabling the package brings the column, the sort and the
 * grouping back with no write at all.
 *
 * Deliberately a separate map and not a stub in `fields`: every other field
 * reader (forms, pickers, the filter builder, the FLS check,
 * {@link isProjectableField}) keeps treating the name as undeclared, which is
 * what it is while the package is off.
 */
export const WITHHELD_FIELDS_KEY = '_withheldFields';

/** One shared empty set, so a dependency list never sees a new identity when nothing is withheld. */
export const NO_WITHHELD_FIELDS: ReadonlySet<string> = new Set<string>();

/**
 * The field map a definition's withheld names were read beside. Lets a reader
 * that holds only the field map (`ObjectGrid`'s grouping decisions take
 * `objectSchema.fields`, not the definition) ask the same question; filled by
 * {@link readWithheldFieldNames}, which every list reader calls on the
 * definition it fetched before handing the definition on.
 */
const withheldByFieldMap = new WeakMap<object, ReadonlySet<string>>();

/**
 * The names `objectDef` marks as withheld by a disabled package. A name the
 * definition also declares in `fields` is not withheld (the platform only
 * marks names the served body leaves out, and a declared field is servable).
 * Empty for anything without the marker.
 */
export function readWithheldFieldNames(objectDef: unknown): ReadonlySet<string> {
  if (!objectDef || typeof objectDef !== 'object') return NO_WITHHELD_FIELDS;
  const def = objectDef as Record<string, unknown>;
  const fields = def.fields;
  const marked = def[WITHHELD_FIELDS_KEY];
  let names: ReadonlySet<string> = NO_WITHHELD_FIELDS;
  if (marked && typeof marked === 'object' && !Array.isArray(marked)) {
    const declared = declaredFieldNames(fields);
    const found = new Set<string>();
    for (const name of Object.keys(marked as Record<string, unknown>)) {
      if (name.length > 0 && !declared.has(name)) found.add(name);
    }
    if (found.size > 0) names = found;
  }
  if (fields && typeof fields === 'object') withheldByFieldMap.set(fields as object, names);
  return names;
}

/**
 * The withheld names read beside this field map by {@link readWithheldFieldNames}.
 * Empty when that definition carried none, or was never read.
 */
export function withheldFieldNamesOfFieldMap(fields: unknown): ReadonlySet<string> {
  if (!fields || typeof fields !== 'object') return NO_WITHHELD_FIELDS;
  return withheldByFieldMap.get(fields as object) ?? NO_WITHHELD_FIELDS;
}

/** Whether a field reference (`project`, or a dotted `project.name`) starts at a withheld field. */
export function refersToWithheldField(ref: unknown, withheld: ReadonlySet<string>): ref is string {
  return typeof ref === 'string' && withheld.size > 0 && withheld.has(ref.split('.')[0]);
}

/**
 * The filter AST without every comparison on a field in `names`, or
 * `undefined` when nothing is left. The shapes are the ones the server reads:
 * an `and` / `or` group, a flat list (implicit AND) and a 2- or 3-element
 * comparison. A group left with one child becomes that child. Anything else is
 * returned as it came. A comparison goes when either field it reads is named:
 * its own, or the one its value compares with. The root names removed are added
 * to `dropped`.
 *
 * One rule for every name set the console leaves out of a request: the
 * draft-only fields of a preview (objectstack#34807) and the fields a disabled
 * package withholds (objectstack#34901). Takes the AST only; a reader holding
 * an authored filter goes through {@link withoutWithheldFilterFields}, which
 * lowers it first.
 */
export function omitFilterFieldsNamed(node: unknown, names: ReadonlySet<string>, dropped: Set<string>): unknown {
  if (!Array.isArray(node) || node.length === 0) return node;
  const head = node[0];
  const keyword = typeof head === 'string' ? head.toLowerCase() : undefined;
  if (keyword === 'and' || keyword === 'or') {
    const kept = node.slice(1)
      .map((child) => omitFilterFieldsNamed(child, names, dropped))
      .filter((child) => child !== undefined);
    if (kept.length === 0) return undefined;
    return kept.length === 1 ? kept[0] : [head, ...kept];
  }
  if (Array.isArray(head)) {
    const kept = node
      .map((child) => omitFilterFieldsNamed(child, names, dropped))
      .filter((child) => child !== undefined);
    return kept.length === 0 ? undefined : kept;
  }
  if (typeof head === 'string' && typeof node[1] === 'string' && node.length <= 3) {
    // objectstack#45477 — a comparison reads its own field, and the second
    // field its value names (`{ $field: 'other' }`); either one withheld makes
    // the data door refuse the read.
    const read = isViewFilterFieldReference(node[2]) ? [head, node[2].$field] : [head];
    const left = read.map((name) => name.split('.')[0]).filter((name) => names.has(name));
    if (left.length > 0) {
      for (const name of left) dropped.add(name);
      return undefined;
    }
  }
  return node;
}

/**
 * objectstack#34989 — an authored filter (a standalone grid's, kanban's,
 * calendar's, gantt's, timeline's, map's or gallery's `filter`) without the
 * comparisons on a withheld field, so the data door does not refuse the whole
 * read with `400 INVALID_FIELD` while the package that adds the field is off.
 *
 * Returns `filter` itself (same identity, same shape on the wire) when nothing
 * is withheld or no comparison names a withheld field; otherwise the lowered
 * AST (`toFilterNode`) with those comparisons left out, or `undefined` when
 * nothing is left. A filter that does not lower is returned as it came: the
 * read raises that refusal itself. The removed root names are added to
 * `dropped` when one is passed.
 */
export function withoutWithheldFilterFields<T>(
  filter: T,
  withheld: ReadonlySet<string>,
  dropped?: Set<string>,
): T | FilterNode | undefined {
  if (withheld.size === 0 || filter === undefined || filter === null) return filter;
  const lowered = toFilterNodeSafely(filter);
  if (!lowered.ok) return filter;
  const removed = new Set<string>();
  const kept = omitFilterFieldsNamed(lowered.node, withheld, removed);
  if (removed.size === 0) return filter;
  if (dropped) for (const name of removed) dropped.add(name);
  // The lowered AST (what `toFilterNode` hands the wire), or nothing when
  // every comparison named a withheld field.
  return kept as FilterNode | undefined;
}

/**
 * objectstack#34989 — an authored sort without its entries on a withheld
 * field (`400 INVALID_SORT` otherwise). Returns `sort` itself when nothing is
 * left out, and anything that is not an entry list as it came, so
 * `convertSortToQueryParams` keeps judging the shapes it judges.
 */
export function withoutWithheldSort<T>(sort: T, withheld: ReadonlySet<string>): T {
  if (withheld.size === 0 || !Array.isArray(sort)) return sort;
  const kept = sort.filter((entry) => !refersToWithheldField((entry as { field?: unknown } | null)?.field, withheld));
  return (kept.length === sort.length ? sort : kept) as T;
}

/** One shared empty list, so a dependency list never sees a new identity when nothing is left out. */
export const NO_WITHHELD_NAMES_LEFT_OUT: readonly string[] = Object.freeze([]);

/**
 * objectstack#40991 — the withheld names a standalone renderer's own read
 * leaves out: the roots of the comparisons {@link withoutWithheldFilterFields}
 * drops from `filter`, of the entries {@link withoutWithheldSort} drops from
 * `sort`, and of any other reference the read names (`refs`, such as a board's
 * lane field). In first-seen order, without repeats; the one shared empty list
 * when nothing is left out.
 *
 * Read from the same `filter` and `sort` the renderer's read is built from, so
 * the notice it draws names exactly what that read lost. A renderer whose
 * records come from a host (a list view's `data`) draws nothing from this: the
 * host prunes its own request and says so in its own notice.
 */
export function withheldNamesLeftOut(
  withheld: ReadonlySet<string>,
  read: { filter?: unknown; sort?: unknown; refs?: readonly unknown[] },
): readonly string[] {
  if (withheld.size === 0) return NO_WITHHELD_NAMES_LEFT_OUT;
  const names = new Set<string>();
  withoutWithheldFilterFields(read.filter, withheld, names);
  if (Array.isArray(read.sort)) {
    for (const entry of read.sort) {
      const field = (entry as { field?: unknown } | null)?.field;
      if (refersToWithheldField(field, withheld)) names.add(field.split('.')[0]);
    }
  }
  for (const ref of read.refs ?? []) {
    if (refersToWithheldField(ref, withheld)) names.add(ref.split('.')[0]);
  }
  return names.size === 0 ? NO_WITHHELD_NAMES_LEFT_OUT : [...names];
}

/**
 * objectstack#34989 — the field names a view-type block binds (`kanban`,
 * `calendar`, `gallery`, `timeline`, `gantt`, the map's flattened block):
 * every `…Field` key's string value and every string in a `…Fields` or
 * `columns` list. Read by name shape rather than from a per-kind list, so a
 * binding key the spec adds to a block is read with no edit here; a value that
 * is not a field of the object simply matches no withheld name.
 */
export function viewBindingFieldRefs(...blocks: unknown[]): string[] {
  const refs: string[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== 'object' || Array.isArray(block)) continue;
    for (const [key, value] of Object.entries(block as Record<string, unknown>)) {
      if (key.endsWith('Field') && typeof value === 'string' && value.length > 0) refs.push(value);
      else if ((key.endsWith('Fields') || key === 'columns') && Array.isArray(value)) {
        for (const item of value) if (typeof item === 'string' && item.length > 0) refs.push(item);
      }
    }
  }
  return refs;
}

function declaredFieldNames(fields: unknown): ReadonlySet<string> {
  if (Array.isArray(fields)) {
    return new Set(
      fields
        .map((f) => (f as { name?: unknown } | null)?.name)
        .filter((n): n is string => typeof n === 'string'),
    );
  }
  if (fields && typeof fields === 'object') return new Set(Object.keys(fields as Record<string, unknown>));
  return NO_WITHHELD_FIELDS;
}
