// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A field rule whose predicate compares a choice field with one of its option
// labels is now refused (#39722), the field-rule sibling of
// validation-condition-option-label-refused. A structured TODO, not a D2
// conversion: the label maps to one value, but whether a rule that never
// applied (or, negated, applied to every record) should start applying now is
// the author's call, so the platform does not rewrite it.
export const entry: SemanticMigration = {
  id: 'field-rule-option-label-refused',
  surface:
    'objects[].fields and objectExtensions[].fields: a field\'s requiredWhen, readonlyWhen or visibleWhen, or an '
    + 'option\'s visibleWhen, that compares a select, radio, multiselect or checkboxes field of the same object, '
    + 'read as record.FIELD or previous.FIELD, with one of its option LABELS where the field stores the option VALUE '
    + '(requiredWhen: record.priority == \'Urgent\' for the option { value: \'urgent\', label: \'Urgent\' }), as '
    + 'FIELD == \'L\', FIELD != \'L\', \'L\' == FIELD, \'L\' != FIELD or a member of FIELD in [...]. Not the shape: '
    + 'a parent.FIELD read on an object with no or two master_detail fields (with exactly one, it is judged against '
    + 'the header\'s options: display-rule-option-label-refused), the membership spelling \'L\' in FIELD, a label that is also some option\'s value, a '
    + 'literal that is neither, a readonly field, a field bound to a shared picklist, a field two object extensions '
    + 'both declare, a label holding a quote or a backslash, a predicate in a dialect other than CEL',
  replacement:
    'Write the option\'s value in place of its label (record.priority == \'urgent\'), as the refusal names it; or '
    + 'drop the predicate',
  reason:
    'A choice field stores the option value and the server evaluates a field rule against the stored record, so a '
    + 'label never equals the field: compared with == or in, a requiredWhen never requires the field, a readonlyWhen '
    + 'never locks it, a visibleWhen never shows it (nor, on a required field, requires it) and an option\'s '
    + 'visibleWhen never offers the option, so a write picking it is refused; with != or a negated in, each holds '
    + 'on every record. All published with no finding. os validate, os build, os lint and the metadata publish '
    + 'door (422 INVALID_METADATA on an object or object extension write) now refuse it as field-rule-option-label, '
    + 'naming the field, the label and the value. No conversion is registered: writing the value makes a rule that '
    + 'never applied start applying, which only the author can decide. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no field-rule-option-label finding. A stored object or extension carrying the '
    + 'shape still loads and its rule evaluates as before; its next publish is refused until the predicate compares '
    + 'the option value or is dropped.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
