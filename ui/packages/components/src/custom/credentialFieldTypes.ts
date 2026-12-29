/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The credential field types: the server stores their value and never hands it
 * back. The form refuses to draw one in the clear, and a filter offers only the
 * empty checks on them, the one comparison the server accepts (objectstack#45129).
 *
 * The rule's one owner is the spec's `isCredentialFieldType`
 * (`@objectstack/spec/data`), the predicate the server's refusal reads. That
 * entry carries the schema graph, which this package keeps out of the
 * console's first load, and `@objectstack/spec/browser-safe` does not serve the
 * name. So the two types are named here, and
 * `__tests__/filter-builder-json-column-operators.test.tsx` holds this set
 * equal to the spec's over every field type.
 */
export const CREDENTIAL_FIELD_TYPES: ReadonlySet<string> = new Set(["password", "secret"])

export function isFilterCredentialType(type: string): boolean {
  return CREDENTIAL_FIELD_TYPES.has(type)
}
