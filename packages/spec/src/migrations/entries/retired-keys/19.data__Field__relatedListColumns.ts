// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049 enforce-or-remove on a relationship field's `relatedListColumns` (#41415, the
// layout ruling of #41407): a related list's columns are the parent's layout. Tombstoned with
// `retiredKey()` on `FieldSchema`. D2: `field-related-list-columns-to-parent`;
// D3: `field-related-list-columns-retired`.
export const entry = 'data/Field:relatedListColumns';
