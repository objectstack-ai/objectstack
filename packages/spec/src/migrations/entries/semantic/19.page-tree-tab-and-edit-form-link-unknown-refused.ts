// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Two more slots of `page-block-field-unknown-refused` (#46174). Notice only: no
// key is removed and no D2 conversion exists, because which field the author
// meant is a choice only they can make.
export const entry: SemanticMigration = {
  id: 'page-tree-tab-and-edit-form-link-unknown-refused',
  surface:
    'Two page block properties that name a field the bound object does not have (`page-field-unknown`, now an error '
    + 'and before a warning), in `os validate` / `lint` / `build` and on a page saved or published through the metadata '
    + 'doors: `userFilters.tabs[].filter` of a `list-view` whose `type` is `tree` and whose `userFilters.element` is `tabs`, and `details[].relationshipField` of '
    + 'an `object-master-detail-form` that edits a record (`mode: \'edit\'` with a `recordId`). A tree '
    + 'list with any other `element`, or none, draws no tabs and keeps the warning. On a form that creates, '
    + '`relationshipField` stays a warning: the form opens, and a save with no lines in it succeeds',
  replacement:
    'Name a field the object declares, or add the field to the object: the listed object for the tab filter, the child '
    + 'object for `relationshipField`. A `relationshipField` can also be left out, and the form then finds the child\'s '
    + 'own reference to the parent. The refusal names the block, the property, the field and the nearest declared name',
  reason:
    'Such a page saved with a warning, and then the server refused the read (400 INVALID_FIELD): the tree list showed '
    + 'an error in place of its records, on opening when the tab is the default one, and the form showed "Failed to load '
    + 'line items" in place of its lines. Stored metadata is not rewritten or refused at boot; the next save or publish '
    + 'of a page carrying such a name is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no page-field-unknown error; a save or publish of every page the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
