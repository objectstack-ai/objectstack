// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The cell rules of a line grid column are judged for the fields they read, as
// the column's `visibleWhen` is (#47896). Notice only: no key is removed and no
// D2 conversion exists, because the field the author meant is theirs to name.
export const entry: SemanticMigration = {
  id: 'grid-column-cell-rule-unknown-field-refused',
  surface:
    'A `readonlyWhen` or `requiredWhen` of a line grid column that reads a field its record does not have: '
    + '`record.FIELD` where the object of the lines has no such field, or `parent.FIELD` where the header object has '
    + 'none. Two names a line can hold without a field are refused with it: a block the server adds on read '
    + '(`attachedOnRead`), and, in `readonlyWhen`, a computed column of the grid that is no field. `requiredWhen` may '
    + 'read a computed column that has an `expr`. On an object or an object extension, in '
    + '`fieldGroups[].formColumns[]` (`expression-invalid`, error); in a page, in the `columns` of a '
    + '`record:line_items` block or of an `object-master-detail-form` `details[]` entry '
    + '(`page-grid-column-condition-invalid`, error). Not judged: a record whose object the checked stack does not '
    + 'declare',
  replacement:
    'Write the name of a field the record has; the message names the nearest one. A field of the header is '
    + '`parent.FIELD`, a field of the line `record.FIELD`. For a computed column that is no field, read the fields its '
    + '`expr` reads, or make it a field of the line: a saved line holds its value only once someone edits the line, so '
    + 'the cell was not locked until then. For an `attachedOnRead` block there is no spelling: a new line does not hold '
    + 'it. A rule that only reads a field nobody has can be removed: '
    + 'it had no effect, unless it asked by `has()` or an optional read (`record.?FIELD`), which answered as for an '
    + 'empty field on every line. One that joins such a read, by `||` or `&&`, to one the grid can evaluate did answer '
    + 'wherever that part decided: rewrite it, do not remove it',
  reason:
    'The grid cannot evaluate a read of a field the record does not have, and fell back in silence: the cell was not '
    + 'locked, or not marked as required. Only the browser console said so. `visibleWhen` of the same column was '
    + 'judged for this already. Stored metadata is not rewritten or refused at boot, and its grid draws as before; the '
    + 'next save or publish that carries such a rule is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no page-grid-column-condition-invalid error and no expression-invalid error on a '
    + '`formColumns` entry; a save or publish of every page and object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'pages'] },
};
