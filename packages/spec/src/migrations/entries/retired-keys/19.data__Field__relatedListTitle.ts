// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049 enforce-or-remove on a relationship field's `relatedListTitle` (#41414 PR 2b, the
// layout ruling of #41407): the title is the parent's layout. Tombstoned with
// `retiredKey()` on `FieldSchema`. D2: `field-title-keys-to-parent`;
// D3: `field-title-keys-to-parent-retired`.
export const entry = 'data/Field:relatedListTitle';
