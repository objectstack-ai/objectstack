// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #36270 — ADR-0049 enforce-or-remove (the maintainer's ruling A: one editing
// model). A grid that renders editable now selects a cell first and opens its
// editor on double-click, Enter, F2 or typing, so `object-grid`'s
// `singleClickEdit` has no single-click entry left to switch.
//
// Registered under 19: the removal first shipped in `@objectstack/spec`
// 19.0.0-next.0 and in no 18.x release, so its tombstone ages from major 19,
// the major whose upgrade first carries it. Tombstoned with `retiredKey()` in
// `ObjectGridPropsSchema` (the surface baseline line carries `[RETIRED]`);
// sources are rewritten by the D2 conversion
// `object-grid-single-click-edit-removed` (a delete, whatever the value).
export const entry = 'ui/ObjectGridProps:singleClickEdit';
