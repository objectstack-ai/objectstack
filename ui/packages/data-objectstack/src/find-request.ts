/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * When a list read is too long for an address, and what it sends instead. An
 * export of that list follows the same length rule ({@link tooLongForAddress}).
 *
 * `find()` is a `GET /data/:object` whose filter travels in the query string,
 * and a filter can carry a list as long as the data makes it: "none of these
 * people" on an approval step names everyone the step waits on. Past a certain
 * length something between the browser and the data refuses the address before
 * the query is read — nginx and Apache at 8 KB for the request line by
 * default, Node's HTTP server at 16 KB for the line and the headers together —
 * and the list shows an error for a query that is perfectly good.
 *
 * `POST /data/:object/query` takes the same query in its body, through the same
 * normalizer (`findData`), so a read past {@link MAX_LIST_READ_QUERY_LENGTH}
 * goes there and answers the same rows. Everything shorter stays a GET.
 */
import type { QueryParams } from '@object-ui/types';

/**
 * The longest query string a list read puts in an address. Under the 8 KB the
 * strictest common default allows for the whole request line, with room left
 * for the host's path prefix.
 */
export const MAX_LIST_READ_QUERY_LENGTH = 6000;

/** Whether a request's query is too long to put in an address. */
export function tooLongForAddress(query: URLSearchParams): boolean {
  return query.toString().length > MAX_LIST_READ_QUERY_LENGTH;
}

/** A read's filter and sort, as `find()` puts them in the GET's query string. */
export interface LoweredListRead {
  /** The filter AST (`translateFilterToAST`), `undefined` for no filter. */
  filter: unknown;
  /** The sort shorthand (`serializeOrderBy`), `undefined` for no sort. */
  sort: string | undefined;
}

/**
 * The sort shorthand (`name,-age`, `name desc`) as the sort nodes a body
 * carries: the query door's body schema takes no sort string. A direction is
 * passed on as written, so the door refuses one it does not know.
 */
function sortNodes(sort: string): Array<{ field: string; order: string }> {
  return sort
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      if (part.startsWith('-')) return { field: part.slice(1).trim(), order: 'desc' };
      const [field, order = 'asc'] = part.split(/\s+/);
      return { field, order: order.toLowerCase() };
    });
}

/**
 * The body's `expand`, when the read asks for part of at least one related
 * record; `undefined` otherwise. The body names every relation's object, so a
 * read that leaves one out brings whole records.
 */
function expandNode(params: QueryParams | undefined): QueryParams['$expandFields'] {
  const { $expand, $expandFields } = params ?? {};
  if (!$expand || !$expandFields) return undefined;
  if (!$expand.some((relation) => $expandFields[relation]?.fields?.length)) return undefined;
  if (!$expand.every((relation) => $expandFields[relation])) return undefined;
  return Object.fromEntries($expand.map((relation) => [relation, $expandFields[relation]]));
}

/**
 * The `POST /data/:object/query` body for `params`, or `undefined` while the
 * read fits in an address. One that asks for part of the related records
 * (`$expandFields`) never does: the GET's `populate` names relations only.
 */
export function longListReadBody(
  params: QueryParams | undefined,
  { filter, sort }: LoweredListRead,
): Record<string, unknown> | undefined {
  const expand = expandNode(params);
  // The filter is the one part whose length follows the data; without one the
  // address is as long as its author wrote it.
  if (!params || (filter === undefined && !expand)) return undefined;

  const { $expand, $select, $search, $searchFields, $top, $skip, $count } = params;
  const search = $search == null ? '' : String($search).trim();
  const body: Record<string, unknown> = filter === undefined ? {} : { filter };
  if (expand) body.expand = expand;
  else if ($expand?.length) body.populate = $expand;
  // Always the id, as on the GET, so every row can be told apart.
  if ($select?.length) body.select = $select.includes('id') ? $select : ['id', ...$select];
  if (search) body.search = search;
  if ($searchFields?.length) body.searchFields = $searchFields;
  if ($top !== undefined) body.top = $top;
  if ($skip !== undefined) body.skip = $skip;
  if ($count === false) body.count = false;

  if (!expand) {
    const query = new URLSearchParams();
    if (sort) query.set('sort', sort);
    for (const [key, value] of Object.entries(body)) {
      query.set(key, key === 'filter' ? JSON.stringify(value) : String(value));
    }
    if (!tooLongForAddress(query)) return undefined;
  }

  if (sort) body.sort = sortNodes(sort);
  return body;
}
