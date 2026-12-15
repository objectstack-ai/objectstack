// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The form and page predicates that display-rule-option-label did not read are
// now judged too (#40293, ruling 7690647748 item 2 option A, step 2): a form
// item's section and field visibleWhen, a page component's visibleWhen, and an
// object-form block's customFields predicates, each against the one object the
// position binds. A structured TODO, not a D2 conversion: the label maps to one
// value, but whether a rule that never applied (or, negated, applied to every
// record) should start applying now is the author's call, so the platform does
// not rewrite it.
export const entry: SemanticMigration = {
  id: 'form-page-predicates-option-label-refused',
  surface:
    'forms[] and pages[]: a predicate that compares a select, radio, multiselect or checkboxes field with one of '
    + 'its option LABELS where the field stores the option VALUE (record.status == \'Confirmed\' for the option '
    + '{ value: \'confirmed\', label: \'Confirmed\' }), as FIELD == \'L\', FIELD != \'L\', \'L\' == FIELD, '
    + '\'L\' != FIELD or a member of FIELD in [...], in: a form item\'s sections[].visibleWhen and '
    + 'sections[].fields[].visibleWhen, read as record.FIELD or previous.FIELD against the options of the form\'s '
    + 'object; a page component\'s visibleWhen, read as record.FIELD against the options of the page\'s row object '
    + '(a record page\'s object, an app page\'s record binding); and an object-form page block\'s '
    + 'customFields[].visibleWhen, readonlyWhen or requiredWhen, read as record.FIELD or previous.FIELD against the '
    + 'options of the object the block binds (its dataSource.object, then its objectName). Not the shape: a page '
    + 'with no row (a home, utility or list page, an app page with no record binding, a page drawn through '
    + 'interfaceConfig.source), a component nested under one that binds a row of its own (dataSource, '
    + 'parentDataSource), an object-form bound to no object, a field the form re-declares (a form field entry\'s '
    + 'own options or type, a customFields member), a bare form view in views[] (a metadata form, rooted at data), '
    + 'a parent.FIELD read, the membership spelling \'L\' in FIELD, a label that is also some option\'s value, a '
    + 'literal that is neither, a readonly field, a field bound to a shared picklist, a field two object '
    + 'extensions both declare, a label holding a quote or a backslash, a predicate in a dialect other than CEL',
  replacement:
    'Write the option\'s value in place of its label (record.status == \'confirmed\'), as the refusal names it; or '
    + 'drop the predicate',
  reason:
    'A choice field stores the option value, and the form renderer and the page\'s node evaluator evaluate these '
    + 'predicates against the form\'s values and the page\'s row, which hold option values, so a label never '
    + 'equals the field: compared with == or in, the form section, form field or page component is never shown '
    + 'and the custom field is never read-only or required; with != or a negated in, each holds on every record. '
    + 'All published with no finding. os validate, os build, os lint and the metadata publish door (422 '
    + 'INVALID_METADATA on a form or page write) now refuse it, as display-rule-option-label, naming the field, '
    + 'the label and the value. No conversion is registered: writing the value makes a rule that never applied '
    + 'start applying, which only the author can decide. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no display-rule-option-label finding. A stored form or page carrying the '
    + 'shape still loads and its predicate evaluates as before; its next publish is refused until the predicate '
    + 'compares the option value or is dropped.',
  relevantWhen: { kind: 'stack-declares', keys: ['forms', 'pages'] },
};
