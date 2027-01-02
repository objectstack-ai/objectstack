// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The last two positions of #41514. A structured TODO, not a D2 conversion: which
// field of the row the author meant by `parent.F` or `previous.F`, and whether a
// rule that never applied should start applying now, are the author's calls.
export const entry: SemanticMigration = {
  id: 'settled-when-unbound-root-and-parent-form-label-refused',
  surface:
    'Two conditions that saved and could not work. (1) objects[] and objectExtensions[]: the settledWhen of a date or '
    + 'datetime deadline field that reads parent or previous in any spelling (parent.status == \'done\', '
    + 'previous.done == true, previous == null). (2) pages[]: in the sections[] of an object-master-detail-form block, a '
    + 'section\'s visibleWhen, a { field } entry\'s visibleWhen and an inline field\'s visibleWhen, readonlyWhen or '
    + 'requiredWhen that compares a select, radio, multiselect or checkboxes field with one of its option LABELS where '
    + 'the field stores the option VALUE, read as record.FIELD or previous.FIELD against the options of the object the '
    + 'block binds (dataSource.object, then objectName). The sections[] of an object-form block were refused for it '
    + 'already (option-label-four-more-positions-refused), with the same literals and fields left unjudged',
  replacement:
    '(1) Where the part that reads record settles the deadline by itself, drop only the part that reads parent or '
    + 'previous, and the result stays what it was: record.status == \'done\' in place of record.status == \'done\' || '
    + 'parent.status == \'done\'. Otherwise read the '
    + 'row itself: record.status == \'done\' in place of previous.status == \'done\'. For a value that lives '
    + 'on the header, keep a copy of it in a field of this object and read that field as record.FIELD; drop '
    + 'settledWhen only if nothing else is in it. (2) Write the option\'s value in place of its label (record.status == \'confirmed\'), as the refusal '
    + 'names it, or drop the condition',
  reason:
    '(1) The console evaluates settledWhen for a row on screen with that row as record. No write is in flight and no '
    + 'line grid is drawn, so nothing binds previous or parent: reading either faults, and that part never '
    + 'settles the deadline; where it is the whole condition, a finished record keeps showing as overdue. A condition '
    + 'that the record part alone makes true (record.status == \'done\' || parent.status == \'done\' in either order, or '
    + 'record.done ? true : parent.done, on a row that is done) did settle the deadline, and is refused too, because its '
    + 'other part never can. (2) The block draws its parent half with the form an object-form '
    + 'block draws, over stored values, so a label never equals the field: with == or in, the section or field never '
    + 'shows; with != or a negated in, it always does. Both published with no finding. os validate, os build, os lint '
    + 'and the metadata publish door (422 INVALID_METADATA on an object, object_extension or page write) now refuse '
    + 'them, as expression-invalid and display-rule-option-label. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no expression-invalid finding on a settledWhen and no display-rule-option-label '
    + 'finding on a page. A stored object, extension or page carrying either shape still loads and works as before. Its '
    + 'next publish is refused, an unrelated edit of it included, until the condition is fixed or dropped; a draft '
    + 'still saves.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'pages'] },
};
