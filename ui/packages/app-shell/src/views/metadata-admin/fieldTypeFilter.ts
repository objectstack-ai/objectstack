// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field types a field picker row accepts, read off its declaration
 * (objectstack#41517, the spec's `FormField.acceptedFieldTypes`).
 *
 * `field-ref` and `field-multi` offer the bound object's fields. A row that
 * declares `acceptedFieldTypes` offers only the fields of those types: an
 * agent's write-back field lists the text, textarea and markdown fields a run
 * can write into, not every field of the object (objectstack#41697). A row
 * that declares none offers every field, as before.
 *
 * A filter on what is OFFERED, never on what is stored: a value already held
 * whose field is of another type stays on screen, marked, so the author sees
 * it and can replace it. The save door keeps its own type check.
 */

/** The declared accepted set, or `undefined` when the row declares none (every field is offered). */
export function acceptedFieldTypesOf(spec: { acceptedFieldTypes?: readonly string[] } | undefined): ReadonlySet<string> | undefined {
  const declared = spec?.acceptedFieldTypes;
  return Array.isArray(declared) && declared.length > 0 ? new Set(declared) : undefined;
}

/**
 * Whether a catalog field may be offered under `accepted`. A field the catalog
 * gives no type is not offered when a set is declared: nothing says it is one
 * of the accepted types.
 */
export function fieldTypeAccepted(accepted: ReadonlySet<string> | undefined, field: { type?: string }): boolean {
  return !accepted || (typeof field.type === 'string' && accepted.has(field.type));
}
