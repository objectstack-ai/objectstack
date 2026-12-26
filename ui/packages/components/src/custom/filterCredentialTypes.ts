/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The field types whose value the server never compares in a filter
 * (objectstack#45129): it accepts only the empty checks on them.
 *
 * The rule's one owner is the spec's `isCredentialFieldType`
 * (`@objectstack/spec/data`), the predicate the server's refusal reads. That
 * entry carries the schema graph, which this package keeps out of the
 * console's first load, and `@objectstack/spec/browser-safe` does not serve the
 * name. So the two types are named here, and
 * `__tests__/filter-builder-json-column-operators.test.tsx` holds this set
 * equal to the spec's over every field type.
 */
const CREDENTIAL_TYPES: ReadonlySet<string> = new Set(["password", "secret"])

export function isFilterCredentialType(type: string): boolean {
  return CREDENTIAL_TYPES.has(type)
}
