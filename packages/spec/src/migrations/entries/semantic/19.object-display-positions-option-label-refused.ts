// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The display rule's object-definition positions that display-rule-option-label
// did not read are now judged too (#40293, ruling 7690647748 item 2 option A,
// step 1): a field's uiReadonlyWhen read as parent.FIELD, a line-grid column's
// own declared options, a 'primary' lookup's inlineColumns, and a row CRUD
// override's predicates. A structured TODO, not a D2 conversion: the label maps
// to one value, but whether a rule that never applied (or, negated, applied to
// every record) should start applying now is the author's call, so the platform
// does not rewrite it.
export const entry: SemanticMigration = {
  id: 'object-display-positions-option-label-refused',
  surface:
    'objects[] and objectExtensions[]: a predicate that compares a select, radio, multiselect or checkboxes field '
    + 'with one of its option LABELS where the field stores the option VALUE (record.status == \'Closed\' for the '
    + 'option { value: \'closed\', label: \'Closed\' }), as FIELD == \'L\', FIELD != \'L\', \'L\' == FIELD, '
    + '\'L\' != FIELD or a member of FIELD in [...], in: a field\'s uiReadonlyWhen read as parent.FIELD, against the '
    + 'options of the one header object every grid-drawing relationship of the line references (a master_detail '
    + 'field with no relatedList or relatedList \'primary\', a lookup with relatedList \'primary\'); a line-grid '
    + 'column\'s readonlyWhen or requiredWhen read as record.NAME where the column NAME declares type \'select\' or '
    + '\'multiselect\' with its own options (against those options); a lookup field\'s inlineColumns[].readonlyWhen '
    + 'or requiredWhen when the lookup has relatedList \'primary\', read as record.FIELD (this object\'s options) or '
    + 'parent.FIELD (the referenced object\'s options); and the visibleWhen or disabledWhen of an object\'s '
    + 'userActions.edit, userActions.delete or userActions.transfer override, read as record.FIELD. Not the shape: '
    + 'a userActions.create or userActions.import override (it reads the host record of a related list), a '
    + 'lookup\'s inlineColumns when the lookup draws no grid, a parent.FIELD where the line\'s grids reference two '
    + 'different headers, a parent.FIELD in a settledWhen (nothing binds parent there), an untyped column\'s or a '
    + 'boolean column\'s options, the membership spelling \'L\' in FIELD, a label that is also some option\'s value, '
    + 'a literal that is neither, a readonly field, a field bound to a shared picklist, a field two object '
    + 'extensions both declare, a label holding a quote or a backslash, a predicate in a dialect other than CEL',
  replacement:
    'Write the option\'s value in place of its label (record.status == \'closed\'), as the refusal names it; or '
    + 'drop the predicate',
  reason:
    'A choice field stores the option value, and the console evaluates these predicates against the stored row '
    + '(the line grid with the header bound as parent, a row CRUD override against the row it gates), so a label '
    + 'never equals the field: compared with == or in, the line grid never locks the cell by hand, the column is '
    + 'never read-only or required, the Edit, Delete or Change Owner button is never shown (or never disabled); '
    + 'with != or a negated in, each holds on every record. All published with no finding. os validate, os build, '
    + 'os lint and the metadata publish door (422 INVALID_METADATA on an object or object extension write) now '
    + 'refuse it, as display-rule-option-label, naming the field, the label and the value. No conversion is '
    + 'registered: writing the value makes a rule that never applied start applying, which only the author can '
    + 'decide. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no display-rule-option-label finding. A stored object or extension carrying '
    + 'the shape still loads and its predicate evaluates as before; its next publish is refused until the predicate '
    + 'compares the option value or is dropped.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
