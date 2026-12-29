/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43869 — an address condition on a field that holds several values.
 *
 * A menu entry's `filters` map is written `filter[<field>]=<value>`, which
 * `parseUrlFilterTriples` reads as equality. The server refuses equality on a
 * field that holds a list (`JSON_COLUMN_INCOMPATIBLE_OPERATORS`,
 * `@objectstack/core`): the question there is membership, `contains`. An
 * address carries one value as text, never a list, so equality has no second
 * meaning to lose here.
 *
 * The READING side answers it, because it holds the object definition and
 * because addresses already saved, bookmarked or sent carry the plain form.
 * The address itself is not rewritten, so the menu entry that wrote it still
 * matches it. Which fields hold several values is the spec's
 * `isMultiValueField`, never a type list of this module's own.
 */

import { isMultiValueField } from '@objectstack/spec/browser-safe';
import type { FilterTriple } from './drillUrlFilters.js';

/** Whether `field` of an object definition's `fields` (a map or a list) holds several values. */
export function holdsSeveralValues(fields: unknown, field: string): boolean {
  if (!fields || typeof fields !== 'object') return false;
  const def = (Array.isArray(fields)
    ? fields.find((f) => f?.name === field)
    : Object.prototype.hasOwnProperty.call(fields, field) ? (fields as Record<string, unknown>)[field] : undefined
  ) as { type?: unknown; multiple?: unknown } | null | undefined;
  return typeof def?.type === 'string' && isMultiValueField({ type: def.type, multiple: def.multiple === true });
}

/**
 * The address's conditions with a text equality on a field that holds several
 * values asked as membership. Every other triple is returned as it is, and so
 * is the list when none changed.
 */
export function askMembershipOnMultiValueFields(triples: FilterTriple[], fields: unknown): FilterTriple[] {
  let changed = false;
  const asked = triples.map((triple): FilterTriple => {
    const [field, op, value] = triple;
    if (op !== '=' || typeof value !== 'string' || !holdsSeveralValues(fields, field)) return triple;
    changed = true;
    return [field, 'contains', value];
  });
  return changed ? asked : triples;
}
