// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43856 — "is any of" on a field that holds several values.
 *
 * A toolbar chip says every choice as `[field, 'in', values]`. The server
 * refuses `in` and `=` on a field that holds a list (`400 INVALID_FILTER`,
 * `JSON_COLUMN_INCOMPATIBLE_OPERATORS` in `@objectstack/core`): there the
 * question is membership, one `contains` per value, and "or" between several.
 *
 * The list lowers it here, on the way to the query, and not in the chip: which
 * fields hold a list is the object definition's to say, and it loads after the
 * chip bar mounts. A saved view may hold the `in` a chip wrote before this, so
 * the view's own filter and the Filter panel's rows pass through as well.
 * Only `in` is lowered: it has one meaning on a list of values. `=` does not,
 * so the server's answer to it stands.
 */

import { isMultiValueField } from '@objectstack/spec/browser-safe';

const NONE: ReadonlySet<string> = new Set();

/** The names of the fields that hold several values. */
export function multiValueFieldNames(fields: unknown): ReadonlySet<string> {
  if (!fields || typeof fields !== 'object') return NONE;
  const names = new Set<string>();
  for (const [key, def] of Object.entries(fields as Record<string, { name?: unknown; type?: unknown; multiple?: unknown } | null | undefined>)) {
    if (typeof def?.type !== 'string') continue;
    if (!isMultiValueField({ type: def.type, multiple: def.multiple === true })) continue;
    names.add(Array.isArray(fields) ? String(def.name) : key);
  }
  return names.size > 0 ? names : NONE;
}

/**
 * A filter node with each `in` on one of `multiValued` written as membership.
 * Every other node comes back as it is, and a node with nothing to lower keeps
 * its identity.
 */
export function lowerMultiValueMembership<T>(node: T, multiValued: ReadonlySet<string>): T {
  if (multiValued.size === 0 || !Array.isArray(node)) return node;
  const [head, operator, value] = node;
  if (typeof head === 'string' && multiValued.has(head) && operator === 'in' && Array.isArray(value)) {
    const members = value.map((member) => [head, 'contains', member]);
    return (members.length === 1 ? members[0] : members.length === 0 ? node : ['or', ...members]) as T;
  }
  // A comparison's own value is never a node: only a group, or a list of
  // nodes, is walked.
  if (!Array.isArray(head) && head !== 'and' && head !== 'or') return node;
  const lowered = node.map((member) => lowerMultiValueMembership(member, multiValued));
  return lowered.some((member, i) => member !== node[i]) ? (lowered as T) : node;
}
