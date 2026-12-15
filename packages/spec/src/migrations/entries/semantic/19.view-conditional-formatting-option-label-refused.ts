// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A list view's row formatting rule whose condition compares a choice field with
// one of its option labels is now refused at the view and page doors (#40293,
// ruling 7690647748 item 1 option A), the row-formatting sibling of
// display-rule-option-label-refused. A structured TODO, not a D2 conversion: the
// label maps to one value, but whether a rule that never styled a row (or,
// negated, styled every row) should start styling now is the author's call, so
// the platform does not rewrite it.
export const entry: SemanticMigration = {
  id: 'view-conditional-formatting-option-label-refused',
  surface:
    'views[] and pages[]: a list view\'s conditionalFormatting[].condition that compares a select, radio, '
    + 'multiselect or checkboxes field of the object the list view binds with one of its option LABELS where the '
    + 'field stores the option VALUE (record.status == \'Confirmed\' for the option { value: \'confirmed\', label: '
    + '\'Confirmed\' }), read as record.FIELD, as FIELD == \'L\', FIELD != \'L\', \'L\' == FIELD, \'L\' != FIELD or a '
    + 'member of FIELD in [...], in: a view\'s list, each listViews entry and a flattened list view, bound by its '
    + 'data.object, then the view\'s objectName or object; and an object-grid, object-kanban or list-view page '
    + 'block, bound by its dataSource.object, then its objectName (a list-view block: its data.object). Not the '
    + 'shape: a list view or block handed rows of its own, which are not the object\'s stored records (a '
    + 'data.provider of value, an object-grid\'s staticData, an object-kanban\'s data cards), a list view on any '
    + 'other provider that is not object (such as schema), which is simply not judged, an object\'s own '
    + 'listViews, a field\'s own conditionalFormatting, a block bound to no object of its own, the membership '
    + 'spelling \'L\' in FIELD, a label that is also some option\'s value, a literal that is neither, a readonly '
    + 'field, a field bound to a shared picklist, a field two object extensions both declare, a label holding '
    + 'a quote or a backslash, a predicate in a dialect other than CEL',
  replacement:
    'Write the option\'s value in place of its label (record.status == \'confirmed\'), as the refusal names it; or '
    + 'drop the rule',
  reason:
    'A choice field stores the option value and the grid, the list and the board evaluate each row formatting '
    + 'rule against the stored row, the first rule that holds styling the row or card, so a label never equals the '
    + 'field: compared with == or in, the rule never styles a row; with != or a negated in, it styles every row and '
    + 'no rule after it is ever reached. Both published with no finding. os validate, os build, os lint and the '
    + 'metadata publish door (422 INVALID_METADATA on a view or page write) now refuse it, as '
    + 'conditional-formatting-option-label, naming the field, the label and the value, read against the options of '
    + 'the object the list view binds. No conversion is registered: writing the value makes a rule that never '
    + 'styled a row start styling, which only the author can decide. ADR-0078 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no conditional-formatting-option-label finding. A stored view or page '
    + 'carrying the shape still loads and its rule evaluates as before; its next publish is refused until the '
    + 'condition compares the option value or the rule is dropped.',
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'pages'] },
};
