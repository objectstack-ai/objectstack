/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The records below a record, in an object whose records form a tree
 * (objectstack#46446).
 *
 * A filter has no "this record or anything below it" operator, so a surface
 * that offers a group together with the groups below it names every one of them.
 * They are read here, level by level, AS THE USER: a record the user may not
 * open is not answered, and neither is anything reached only through it, which
 * is the rule the engine applies to a condition on a related record.
 */

import type { DataSource } from '@object-ui/types';
import { extractRecords } from './extract-records.js';

/**
 * The most records one choice may cover, the chosen ones included: the engine's
 * own cap on a condition over a related record (`RELATION_FILTER_ID_CAP`,
 * `@objectstack/objectql`). Past it the choice is refused, never cut: a cut list
 * would make a number that is too small and looks complete.
 */
export const TREE_DESCENDANT_LIMIT = 1000;

/** Records one read asks for. Below any page size a host is known to allow (`OS_DATA_MAX_PAGE_SIZE`). */
const PAGE_SIZE = 500;

/**
 * The field that holds each record's parent, when the object's records form a
 * tree: its first `tree` field. `reference` is optional on a `tree` and may only
 * name the object itself, so a `tree` naming another object is passed over.
 *
 * A plain lookup back to the same object is NOT a tree: only a `tree` field is
 * refused a loop by the server, and a lookup may mean something else ("replaced
 * by").
 *
 * @param objectSchema - The object's definition, `fields` as the record or the list.
 */
export function treeParentFieldOf(objectSchema: unknown, objectName: string): string | undefined {
  const fields = (objectSchema as { fields?: unknown } | null | undefined)?.fields;
  if (!fields || typeof fields !== 'object') return undefined;
  const entries: Array<[unknown, unknown]> = Array.isArray(fields)
    ? fields.map((def) => [(def as { name?: unknown } | null)?.name, def])
    : Object.entries(fields);
  for (const [name, def] of entries) {
    const { type, reference } = (def ?? {}) as { type?: unknown; reference?: unknown };
    if (type !== 'tree' || typeof name !== 'string' || !name) continue;
    if (reference === undefined || reference === null || reference === objectName) return name;
  }
  return undefined;
}

export type TreeDescendants<Id extends string | number = string | number> =
  /** The chosen records and every record below them the user may open. */
  | { status: 'ok'; ids: Id[] }
  /** More than the limit: no list, because a cut one would read as complete. */
  | { status: 'too-many' };

/**
 * Read `ids` and every record below them.
 *
 * One read per level, each page by page to its end. A record already seen is not
 * followed again, so a loop in stored data ends. Rejects when a read does: the
 * caller has no complete list then, and says so.
 */
export async function readTreeDescendants<Id extends string | number>(
  dataSource: Pick<DataSource, 'find'>,
  objectName: string,
  parentField: string,
  ids: readonly Id[],
  limit: number = TREE_DESCENDANT_LIMIT,
): Promise<TreeDescendants<Id>> {
  const seen = new Map<string, Id>();
  for (const id of ids) seen.set(String(id), id);
  let level: Id[] = [...seen.values()];
  while (level.length > 0) {
    if (seen.size > limit) return { status: 'too-many' };
    const below: Id[] = [];
    for (let skip = 0; ; ) {
      const answer = await dataSource.find(objectName, {
        $filter: { [parentField]: { $in: level } },
        $select: ['id'],
        $orderby: [{ field: 'id', order: 'asc' }],
        $top: PAGE_SIZE,
        $skip: skip,
      });
      const records = extractRecords(answer) as Array<{ id?: Id | null } | null>;
      for (const record of records) {
        const id = record?.id;
        if (id === undefined || id === null || seen.has(String(id))) continue;
        seen.set(String(id), id);
        below.push(id);
      }
      if (seen.size > limit) return { status: 'too-many' };
      skip += records.length;
      const more = (answer as { hasMore?: unknown } | null | undefined)?.hasMore;
      if (records.length === 0 || (typeof more === 'boolean' ? !more : records.length < PAGE_SIZE)) break;
    }
    level = below;
  }
  return { status: 'ok', ids: [...seen.values()] };
}
