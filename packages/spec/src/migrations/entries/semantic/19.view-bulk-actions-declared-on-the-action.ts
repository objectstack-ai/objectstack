// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #36496 — step 2 of the maintainer's rulings on #36495 (actions are arranged
// on the object, split by list and record; all three kinds are declared by the
// action) — the D3 entry of the move of a list view's `bulkActions` onto the
// actions. The data half is mechanical where one stack holds the views, the
// actions and the object (the D2 conversion
// `view-bulk-actions-to-action-selection`); what it cannot do is a list it
// leaves as stored, and the change every other view of the object sees.
export const entry: SemanticMigration = {
  id: 'view-bulk-actions-declared-on-the-action',
  surface: 'view.list.bulkActions — retired; `selection` joined `action.locations`, and `selection` joined the '
    + 'scopes of `object.actionLayout`',
  replacement:
    'add `\'selection\'` to the `locations` of each action the selection bar should draw: it is drawn on the '
    + 'selection bar of every grid of its object, once two or more rows are selected, and run once per selected '
    + 'record. The object\'s `actionLayout.selection` (`{ pinned, more }`) orders the bar and chooses its buttons. '
    + 'A view\'s own `bulkActionDefs` stay on the view and lead the bar',
  reason:
    'The actions a selection offers are the object\'s, not one view\'s. The D2 conversion '
    + '`view-bulk-actions-to-action-selection` adds `selection` to every action a list names, deletes the key, '
    + 'and writes `actionLayout.selection` where the lists were not in the bar\'s default order. Two things are '
    + 'left to the upgrading author. First, every view of the object now draws the same actions: a view that '
    + 'listed none draws the ones another view listed, and a page or record child table that shows the object '
    + 'in a grid draws them too; the built-in bulk Delete is drawn wherever the object allows a delete, beside '
    + 'them. Second, the lists the conversion leaves as stored, each with a TODO: a stored `view` row read '
    + 'alone (its actions are not beside it), a list naming an action the metadata does not declare on the '
    + 'view\'s object or naming `delete`, lists of one object in contradicting orders, and an order that needs '
    + '`actionLayout.selection` on an object the metadata does not carry. A list left as stored is refused by '
    + 'the protocol-19 schema until it is moved by hand',
  acceptanceCriteria:
    'No list view, object list view or page `list-view` block declares `bulkActions`; every action a selection '
    + 'bar should draw declares `selection` in its `locations`, and the object\'s `actionLayout.selection` states '
    + 'the order where the default order is not the one wanted. Every TODO the migration reports is moved by '
    + 'hand, and each stored view row that carried a list is saved again without it.',
  conversionIds: ['view-bulk-actions-to-action-selection'],
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'objects', 'pages'] },
};
