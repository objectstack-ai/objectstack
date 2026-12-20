// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0049 enforce-or-remove on a field translation's `relatedListTitle` (#41414 PR 2b): the
// translated title moves under the parent with the authored one. Tombstoned with
// `retiredKey()` on `FieldTranslationSchema`. D2: `field-title-keys-to-parent`;
// D3: `field-title-keys-to-parent-retired`.
export const entry = 'system/FieldTranslation:relatedListTitle';
