// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #46726: the field the line grid stamps with each line's position was picked
// by its name alone, so a drag wrote 0, 1, 2 over what people had typed in a
// text field of that name. A semantic entry and not a conversion: every object
// parses as it did, and whether such a field holds a position or people's own
// text is for its author to say.
export const entry: SemanticMigration = {
  id: 'line-position-field-is-a-number',
  surface:
    'objects[].fields and objectExtensions[].fields of an object whose records are edited as lines of a parent: a field '
    + 'named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort` whose type is not `number`. The '
    + 'line grid no longer writes the lines\' order into it. It is an ordinary field: a derived grid and the line\'s form '
    + 'show it where they show a field of its type',
  replacement:
    'Where the field holds the order of the lines, add a `number` field with one of these names and copy the stored order '
    + 'into it as numbers. Changing the type of the old field in place converts no stored value, and saving the '
    + 'object that way answers 409 `destructive_change` until it is sent again with `force`. Where the field '
    + 'holds a value people type or pick, change nothing: it is kept now. To leave it out of the grid, '
    + 'list the columns in the placing group\'s `formColumns`. Where the `number` position field is a listed column '
    + 'people can type in, their numbers stay when a line is added or removed, and a moved line hands the same numbers out '
    + 'again in the new order, so a number that must stay with its line through a move needs another field name',
  reason:
    'The grid keeps the order of the lines in their position field: it writes 0, 1, 2 into every line whenever a line is '
    + 'added, removed or moved, or, where the field is a listed column people can type in, hands their own numbers out in '
    + 'the new order. The field was picked by its name alone, so a text `sequence` or a select `sort` lost what people had put in it. A `number` '
    + 'field is the only one picked now. An object without one keeps no dragged order: its lines come in the order they '
    + 'were created in, or, where they are only read, in the sort of its default list view if it has one',
  acceptanceCriteria:
    'For each object edited as lines, drag a line, save and reload: the lines keep the order they were dragged into '
    + 'where that order matters, and no field but the `number` position field has changed.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
