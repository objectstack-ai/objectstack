// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A display rule whose predicate compares a choice field with one of its option
// labels is now refused (#39792, ruling 7500722162 option A), the display-rule
// sibling of field-rule-option-label-refused; and a field rule's parent.FIELD
// read, which that entry left out, is judged against the header's options. A
// structured TODO, not a D2 conversion: the label maps to one value, but whether
// a rule that never applied (or, negated, applied to every record) should start
// applying now is the author's call, so the platform does not rewrite it.
export const entry: SemanticMigration = {
  id: 'display-rule-option-label-refused',
  surface:
    'objects[] and objectExtensions[]: a predicate that compares a select, radio, multiselect or checkboxes field '
    + 'with one of its option LABELS where the field stores the option VALUE (uiReadonlyWhen: record.status == '
    + '\'Confirmed\' for the option { value: \'confirmed\', label: \'Confirmed\' }), as FIELD == \'L\', FIELD != \'L\', '
    + '\'L\' == FIELD, \'L\' != FIELD or a member of FIELD in [...], in: an object\'s or a field\'s uiReadonlyWhen, '
    + 'read as record.FIELD or previous.FIELD; a field\'s settledWhen, read as record.FIELD; a fieldGroups[].visibleWhen on an object or an object extension; a master_detail '
    + 'field\'s inlineColumns[].readonlyWhen or requiredWhen, read as record.FIELD (this object\'s options) or '
    + 'parent.FIELD (the referenced header object\'s options); and a field\'s requiredWhen, readonlyWhen or '
    + 'visibleWhen, or an option\'s visibleWhen, read as parent.FIELD on an object with exactly one master_detail '
    + 'field (the header object\'s options). Not the shape: a list view\'s or a field\'s own conditionalFormatting, '
    + 'the membership spelling \'L\' in FIELD, a label that is also some option\'s value, a literal that is neither, '
    + 'a readonly field, a field bound to a shared picklist, a field two object extensions both declare, a label '
    + 'holding a quote or a backslash, a predicate in a dialect other than CEL',
  replacement:
    'Write the option\'s value in place of its label (record.status == \'confirmed\'), as the refusal names it; or '
    + 'drop the predicate',
  reason:
    'A choice field stores the option value and the console evaluates these predicates against the stored record '
    + '(the server too, for a field rule\'s parent.FIELD), so a label never equals the field: compared with == or '
    + 'in, a uiReadonlyWhen never locks by hand, a settledWhen never settles the deadline, a field group\'s '
    + 'visibleWhen never shows it, a line-grid column is never read-only or required, and a field rule on a line '
    + 'never applies; with != or a negated in, each holds on every record. All published with no finding. os '
    + 'validate, os build, os lint and the metadata publish door (422 INVALID_METADATA on an object or object '
    + 'extension write) now refuse it, as display-rule-option-label (field-rule-option-label for a field rule\'s '
    + 'parent.FIELD), naming the field, the label and the value. No conversion is registered: writing the value '
    + 'makes a rule that never applied start applying, which only the author can decide. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no display-rule-option-label and no field-rule-option-label finding. A '
    + 'stored object or extension carrying the shape still loads and its rule evaluates as before; its next '
    + 'publish is refused until the predicate compares the option value or is dropped.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
