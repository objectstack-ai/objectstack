/**
 * ObjectUI — the order a document's lines are read in
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { deriveInlineGridSortField } from '@objectstack/spec/browser-safe';
import { isPlatformSortableField, readObjectSortability } from './column-sortability.js';
import { convertSortToQueryParams, type QuerySortEntry } from './sort-query.js';
import { isUnmaterializedFieldType } from './unmaterialized-fields.js';

/** One entry of a sort, the array spelling of `$orderby`. */
export interface LineOrderEntry {
  field: string;
  order: 'asc' | 'desc';
}

/**
 * objectstack#46624 — the order every surface reads a document's lines in, the
 * children of a `master_detail` relationship, where the page's own block writes
 * no `sort`. A read without a sort leaves the order to the database.
 *
 * 1. `declared`, the sort of the child's default list view
 *    ({@link defaultListViewSort}, objectstack#11345). A surface where people
 *    drag lines into place passes none.
 * 2. Else the child's line-position field, the one the line grid stamps
 *    (`deriveInlineGridSortField`).
 * 3. Else the order the lines were created in.
 *
 * In the last two the record id breaks ties. `childDef` is the child's
 * definition as served: a field left out of it (the reader may not see it), or
 * one the server does not sort by, is not asked for, because the server refuses
 * the whole read for one.
 */
export function documentLineOrder(
  childDef: { fields?: unknown } | null | undefined,
  declared?: readonly LineOrderEntry[],
): LineOrderEntry[] {
  const sorts = (field: string) => sortsBy(childDef, field);
  const inherited = askable(childDef, declared);
  if (inherited.length > 0) return inherited;
  const position = deriveInlineGridSortField(childDef);
  if (position && sorts(position)) return byField(position);
  return sorts('created_at') ? byField('created_at') : [{ field: 'id', order: 'asc' }];
}

/**
 * Whether the server orders `childDef`'s records by `field`. Its own answer
 * where the definition carries one (`readObjectSortability`: an object read by
 * name does); a definition out of a list carries none, and is judged by the two
 * facts that answer is made of, a type with no stored column and the author's
 * `sortable: false`.
 */
function sortsBy(childDef: { fields?: unknown } | null | undefined, field: string): boolean {
  const fields = childDef?.fields;
  if (!fields || typeof fields !== 'object' || !Object.prototype.hasOwnProperty.call(fields, field)) return false;
  const served = readObjectSortability(childDef);
  if (served) return isPlatformSortableField(served, field);
  const def = (fields as Record<string, { sortable?: unknown } | null | undefined>)[field];
  return !isUnmaterializedFieldType(def) && def?.sortable !== false;
}

/** The entries of `declared` the server orders `childDef`'s records by, in a list of its own. */
const askable = (childDef: { fields?: unknown } | null | undefined, declared: readonly LineOrderEntry[] | undefined): LineOrderEntry[] =>
  (declared ?? []).filter(({ field }) => field === 'id' || sortsBy(childDef, field));

const byField = (field: string): LineOrderEntry[] => [{ field, order: 'asc' }, { field: 'id', order: 'asc' }];

/**
 * {@link documentLineOrder} when `relationshipField` of the child makes its
 * records the lines of `parentName` (a `master_detail` to it); `undefined` for
 * any other relationship, whose list keeps the order it has. `listed` is the
 * child as the object registry lists it, with its view items merged in, where
 * the caller has it beside `childDef`.
 */
export function relatedLineOrder(
  childDef: ObjectWithListViews | null | undefined,
  relationshipField: string | undefined,
  parentName: string | undefined,
  listed: ObjectWithListViews | null | undefined = childDef,
): LineOrderEntry[] | undefined {
  const fields = childDef?.fields as Record<string, { type?: unknown; reference?: unknown } | undefined> | null | undefined;
  const relationship = relationshipField ? fields?.[relationshipField] : undefined;
  if (relationship?.type !== 'master_detail' || !parentName || relationship.reference !== parentName) return undefined;
  return documentLineOrder(childDef, defaultListViewSort(listed));
}

/** The list views of an object as the registry merges them: `list` is the view item flagged `isDefault`. */
export interface ObjectWithListViews {
  fields?: unknown;
  list?: unknown;
  listViews?: unknown;
}

/**
 * The sort of an object's default list view (objectstack#11345), which the
 * related lists of its records inherit, normalized to the ARRAY arm.
 *
 * Both arms are lowered through `convertSortToQueryParams` — the repo's ONE
 * definition of the authored-`sort` dialects — so no second parser of the
 * legacy `'field desc'` string can drift from it. Its return is a
 * field→direction map; re-expanding it preserves the authored key order because
 * every ObjectStack field name matches `^[a-z_][a-z0-9_]*$` (spec
 * `field.zod.ts`), so none is an integer-like key that JS would hoist.
 *
 * Returns `undefined` — never `[]` — when nothing orderable was declared.
 */
export function defaultListViewSort(object: ObjectWithListViews | null | undefined): LineOrderEntry[] | undefined {
  const map = convertSortToQueryParams(defaultListViewOf(object)?.sort as QuerySortEntry[] | undefined);
  if (!map) return undefined;
  const entries = Object.entries(map).map(([field, order]) => ({ field, order }));
  return entries.length > 0 ? entries : undefined;
}

/**
 * objectstack#48156 — the order a picker lists an object's records in when
 * nothing else says one: the sort of the object's default list view
 * ({@link defaultListViewSort}), as a derived related list has it, less the
 * fields the server does not sort by. `listed` is the object as the registry
 * lists it, where the caller has it beside `objectDef`, as in
 * {@link relatedLineOrder}. `undefined`, never `[]`, where that leaves nothing:
 * the query then names no order.
 */
export function defaultListOrder(
  objectDef: ObjectWithListViews | null | undefined,
  listed: ObjectWithListViews | null | undefined = objectDef,
): LineOrderEntry[] | undefined {
  const order = askable(objectDef, defaultListViewSort(listed));
  return order.length > 0 ? order : undefined;
}

/**
 * objectstack#40888 — an object's default list view: the merged `list` (the
 * view item flagged `isDefault`), else the object's own first declared inline
 * `listViews` entry, else the first served item.
 */
function defaultListViewOf(object: ObjectWithListViews | null | undefined): { sort?: unknown } | undefined {
  if (object?.list) return object.list;
  const views = object?.listViews;
  if (!views || typeof views !== 'object') return undefined;
  const entries = Object.values(views).filter(
    (view): view is { sort?: unknown } => !!view && typeof view === 'object',
  );
  // A served view item carries `isDefault` (here `false`: a `true` one is
  // `list`); the object's own inline entries carry none.
  const own = entries.find((view) => !Object.prototype.hasOwnProperty.call(view, 'isDefault'));
  return own ?? entries[0];
}
