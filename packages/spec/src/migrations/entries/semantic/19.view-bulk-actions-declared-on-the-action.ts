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
    + 'A view\'s own `bulkActionDefs` stay on the view: they lead the bar while the object sets no '
    + '`actionLayout.selection`, and with the arm set only its `pinned` names are buttons, so the defs lead the '
    + 'bar\'s 「More」',
  reason:
    'The actions a selection offers are the object\'s, not one view\'s. The D2 conversion '
    + '`view-bulk-actions-to-action-selection` adds `selection` to every action a list names, deletes the key, '
    + 'and writes `actionLayout.selection` where the lists were not in the bar\'s default order; a view whose '
    + 'defs were buttons then draws them at the head of the bar\'s 「More」. A list that named `delete` (the '
    + 'grid\'s built-in bulk Delete) keeps its view\'s Delete: the grid draws the built-in one on a view with no '
    + '`bulkActionDefs`, and beside authored defs, which switch it off, the conversion adds a '
    + '`{ name: \'delete\', operation: \'delete\' }` def. Two things are '
    + 'left to the upgrading author. First, every view of the object now draws the same actions: a view that '
    + 'listed none draws the ones another view listed, and a page or record child table that shows the object '
    + 'in a grid draws them too. The built-in bulk Delete no longer follows a view\'s list: a grid draws it '
    + 'wherever the object allows a delete, on every view with no `bulkActionDefs`, and a view with authored '
    + 'defs draws it only through a `{ name: \'delete\', operation: \'delete\' }` def; so a view whose list named '
    + 'actions but not `delete`, with no defs, now draws Delete (maintainer ruling 7268555255, accepted and '
    + 'declared), and the conversion names each such view in a notice. Second, the lists the conversion leaves as stored, each with a TODO: a stored `view` row read '
    + 'alone (its actions are not beside it), a list naming an action the metadata does not declare on the '
    + 'view\'s object, lists of one object in contradicting orders, and an order that needs '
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
