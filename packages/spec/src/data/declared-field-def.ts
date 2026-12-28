// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Read one declared field definition off either `fields` shape — the record
 * shape (`fields: { organization_id: {...} }`) or the array shape
 * (`fields: [{ name: 'organization_id', ... }]`). The array element's `name`
 * key duplicates what the record shape expresses as the map key, so it is
 * removed before the identity comparison — the same exclusion the #7859
 * guard's `equalsShippedDef` applies, for the same reason: both shapes must
 * reach the same verdict about the same column.
 *
 * `present` distinguishes "the document does not mention this column" (the
 * injection provides it) from "the document mentions it in a shape this module
 * cannot read" (the author's — `resolveInjectedColumnProvenance`'s fail
 * direction requires the two to answer differently).
 */
export function readDeclaredFieldDef(
  doc: unknown,
  name: string,
): { present: boolean; def?: Record<string, unknown> } {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { present: false };
  const fields = (doc as { fields?: unknown }).fields;
  if (Array.isArray(fields)) {
    const found = fields.find(
      (f) => !!f && typeof f === 'object' && (f as { name?: unknown }).name === name,
    );
    if (found === undefined) return { present: false };
    const copy = { ...(found as Record<string, unknown>) };
    delete copy.name;
    return { present: true, def: copy };
  }
  if (!fields || typeof fields !== 'object') return { present: false };
  const value = (fields as Record<string, unknown>)[name];
  if (value === undefined) return { present: false };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { present: true };
  return { present: true, def: value as Record<string, unknown> };
}
