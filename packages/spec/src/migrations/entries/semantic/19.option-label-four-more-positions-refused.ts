// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The positions display-rule-option-label and conditional-formatting-option-label
// did not read (#41514). A structured TODO, not a D2 conversion: the label maps to
// one value, but whether a rule that never applied should start applying now is
// the author's call, so the platform does not rewrite it.
export const entry: SemanticMigration = {
  id: 'option-label-four-more-positions-refused',
  surface:
    'objects[] and pages[]: a predicate that compares a select, radio, multiselect or checkboxes field with one of '
    + 'its option LABELS where the field stores the option VALUE (record.status == \'Confirmed\' for the option '
    + '{ value: \'confirmed\', label: \'Confirmed\' }), as FIELD == \'L\', FIELD != \'L\', \'L\' == FIELD, '
    + '\'L\' != FIELD or a member of FIELD in [...], in: conditionalFormatting[].condition of a list view in an '
    + 'object\'s own listViews, read as record.FIELD against the object\'s options (or those of the list view\'s '
    + 'data.object); an object\'s own uiReadonlyWhen read as parent.FIELD, against the options of the one object '
    + 'whose field group places the object\'s lines; conditionalFormatting[].condition of an object-grid page block '
    + 'that names its object in data.object; and, in an object-form page block\'s sections[], a section\'s '
    + 'visibleWhen (not in a wizard, which reads none), a { field } entry\'s visibleWhen and an inline field\'s '
    + 'visibleWhen, readonlyWhen or requiredWhen, read as record.FIELD or previous.FIELD against the options of the '
    + 'object the block binds. The same literals and fields as in display-rule-option-label-refused stay unjudged. '
    + 'One reading also got right: an object-grid with a data.object and a different objectName is now read against '
    + 'data.object, the object it lists, so a condition refused for the other object\'s label is accepted',
  replacement:
    'Write the option\'s value in place of its label (record.status == \'confirmed\'), as the refusal names it; or '
    + 'drop the predicate or the formatting rule',
  reason:
    'A choice field stores the option value, and the console evaluates these predicates against stored values, so a '
    + 'label never equals the field: compared with == or in, the row is never styled, the line cell never locked, the '
    + 'form section or field never shown; with != or a negated in, each holds on every record. All published with no '
    + 'finding. os validate, os build, os lint and the metadata publish door (422 INVALID_METADATA on an object or '
    + 'page write) now refuse it, as conditional-formatting-option-label or display-rule-option-label, naming the '
    + 'field, the label and the value. No conversion is registered: writing the value makes a rule that never applied '
    + 'start applying, which only the author can decide. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no conditional-formatting-option-label and no display-rule-option-label '
    + 'finding. A stored object or page carrying the shape still loads and works as before. Its next publish is '
    + 'refused, an unrelated edit of the object included, until the predicate compares the option value or is '
    + 'dropped; a draft still saves.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'pages'] },
};
