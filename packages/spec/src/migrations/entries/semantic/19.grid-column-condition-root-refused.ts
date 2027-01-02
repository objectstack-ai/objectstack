// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A line grid column's conditions are judged for what the grid can evaluate,
// on a page as on an object's field group (#46579). Notice only: no key is
// removed and no D2 conversion exists, because what the author meant to ask is
// a choice only they can make.
export const entry: SemanticMigration = {
  id: 'grid-column-condition-root-refused',
  surface:
    'A condition of a line grid column that the grid cannot evaluate. In a page, in the `columns` of a '
    + '`record:line_items` block or of an `object-master-detail-form` `details[]` entry '
    + '(`page-grid-column-condition-invalid`, error): a `visibleWhen` that reads anything but a field of the header '
    + 'record as `parent.FIELD`, names a field the header does not have or reads through one of its reference '
    + 'fields; a `readonlyWhen` or `requiredWhen` that reads a root other than `record` (the line) and `parent` '
    + '(the header), or a bare name; and any of the three that is not valid CEL or calls an unknown function. On an '
    + 'object or an object extension, in `fieldGroups[].formColumns[]` (`expression-invalid`, error): the same '
    + '`readonlyWhen` and `requiredWhen`; `visibleWhen` was judged there already. Not the shape: the columns of a '
    + '`grid` field in an `object-form`, and those of an `<ObjectForm subforms>` entry in a page source',
  replacement:
    'Write a header field as `parent.FIELD` and, in `readonlyWhen` or `requiredWhen`, a field of the line as '
    + '`record.FIELD`. Move a rule about one line from `visibleWhen` to one of those two. A condition that '
    + 'only reads what the grid does not bind has had no effect and may be removed. One that joins such a read, by '
    + '`||` or `&&`, to one the grid binds did answer wherever the bound part decided: rewrite it, do not remove it',
  reason:
    'The grid binds only the header for `visibleWhen`, and the line and the header for the other two. A condition it '
    + 'cannot evaluate for the record at hand fell back in silence: the column showed, the cell was not locked, the '
    + 'cell was not marked as required. Only the browser console said so. Stored metadata is not rewritten or refused at boot, '
    + 'and its grid draws as before; the next save or publish that carries such a condition is refused with the fix '
    + 'named.',
  acceptanceCriteria:
    'os validate reports no page-grid-column-condition-invalid error and no expression-invalid error on a '
    + '`formColumns` entry; a save or publish of every page and object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'pages'] },
};
