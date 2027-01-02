// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48429 — whether the heading of a picker column offers a sort: the
 * server refuses the whole read for a sort it cannot perform, a formula's above
 * all, so such a heading offers none.
 */

import { isPlatformSortableField, isUnmaterializedFieldType, readObjectSortability } from '@object-ui/core';

/**
 * Whether the server orders the picker's records by `field`. Its own answer
 * where `objectSchema` carries one (an object read by name does). Else the two
 * facts that answer is made of: a type with no stored column, and the author's
 * `sortable: false`. A field nothing is known about keeps its sort.
 */
export function lookupColumnSorts(
  objectSchema: { fields?: unknown } | null | undefined,
  fieldsMeta: Record<string, unknown> | null | undefined,
  field: string,
): boolean {
  if (field === 'id') return true;
  const served = readObjectSortability(objectSchema);
  if (served) return isPlatformSortableField(served, field);
  const fields = (fieldsMeta ?? objectSchema?.fields) as Record<string, { sortable?: unknown } | null | undefined> | null | undefined;
  const def = fields?.[field];
  return !isUnmaterializedFieldType(def) && def?.sortable !== false;
}
