// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A validation rule whose condition compares a choice field with one of its
// option labels is now refused (#39441). A structured TODO, not a D2
// conversion: the label maps to one value, but whether a rule that never fired
// (or, negated, refused every write) should start enforcing now is the
// author's call, so the platform does not rewrite it.
export const entry: SemanticMigration = {
  id: 'validation-condition-option-label-refused',
  surface:
    'objects[].validations[] and objectExtensions[].validations[]: a condition or when predicate (a conditional '
    + 'rule\'s then / otherwise branches included) that compares a select, radio, multiselect or checkboxes field '
    + 'of the rule\'s object, read as record.FIELD or previous.FIELD, with one of its option LABELS where the field '
    + 'stores the option VALUE (record.priority == \'Urgent\' for the option { value: \'urgent\', label: \'Urgent\' }), '
    + 'as FIELD == \'L\', FIELD != \'L\', \'L\' == FIELD, \'L\' != FIELD or a member of FIELD in [...]. Not the shape: '
    + 'the membership spelling \'L\' in FIELD, a label that is also some option\'s value, a literal that is '
    + 'neither, a readonly field, a field bound to a shared picklist, a field two object extensions both declare, a '
    + 'label holding a quote or a backslash, a predicate in a dialect other than CEL, a rule with active: false',
  replacement:
    'Write the option\'s value in place of its label (record.priority == \'urgent\'), as the refusal names it; or '
    + 'switch the rule off with active: false',
  reason:
    'A choice field stores the option value and the rule validator evaluates the condition against the stored '
    + 'record as written, so a label never equals the field: compared with == or in the rule never fires, and with '
    + '!= or a negated in it refuses every write, the records holding the value included. Both published with no '
    + 'finding. os validate, os build, os lint and the metadata publish door (422 INVALID_METADATA on an object or '
    + 'object extension write) now refuse it as validation-condition-option-label, naming the field, the label and '
    + 'the value. No conversion is registered: writing the value makes a rule that never fired start refusing '
    + 'writes, which only the author can decide. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no validation-condition-option-label finding. A stored object or extension '
    + 'carrying the shape still loads and its rule evaluates as before; its next publish is refused until the '
    + 'condition compares the option value or the rule is switched off.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
