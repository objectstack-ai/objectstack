// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049 enforce-or-remove on a relationship field's `inlineAmountField` (#41414, the
// layout ruling of #41407): how the parent's form edits a placed child is the
// parent's layout, written on the field group that places it. Tombstoned with
// `retiredKey()` on `FieldSchema`. D2: `field-inline-grid-keys-to-placing-group`;
// D3: `field-inline-grid-keys-to-placing-group-retired`.
export const entry = 'data/Field:inlineAmountField';
