// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Does an object declare an `owner_id` field of its own? Takes the object's
 * `fields` in both spellings, unparsed. Package-internal: `data/index.ts` does
 * not export it.
 */
export function declaresOwnerField(fields: unknown): boolean {
  if (Array.isArray(fields)) return fields.some((field) => (field as { name?: unknown } | null)?.name === 'owner_id');
  return typeof fields === 'object' && fields !== null && Object.prototype.hasOwnProperty.call(fields, 'owner_id');
}
