// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #36496 (maintainer rulings on the card: actions are arranged on the object,
// split by list and record; all three kinds are declared by the action, step
// 2). A list view's `bulkActions` named the actions its selection bar drew;
// those actions are the object's, so an action now declares `selection` in
// its `locations` and the object's `actionLayout.selection` orders the bar.
// Tombstoned with `retiredKey()`; `bulkActionDefs` stay on the view. D2:
// `view-bulk-actions-to-action-selection`; D3:
// `view-bulk-actions-declared-on-the-action`.
export const entry = 'ui/ObjectListView:bulkActions';
