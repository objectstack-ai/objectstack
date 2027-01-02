// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Two more slots of `page-block-field-unknown-refused` (#46918). Notice only: no
// key is removed and no D2 conversion exists, because which field the author
// meant is a choice only they can make.
export const entry: SemanticMigration = {
  id: 'page-grid-tab-and-search-field-unknown-refused',
  surface:
    'Two properties of a `list-view` page block drawn as a grid (`type` is `grid` or left out) with a `grouping` that '
    + 'name a field the bound object does not have (`page-field-unknown`, now an error and before a warning), in '
    + '`os validate` / `lint` / `build` and on a page saved or published through the metadata doors: `searchableFields`, '
    + 'and `userFilters.tabs[].filter` with `userFilters.element: \'tabs\'`. Both keep the warning in a grid without a '
    + '`grouping`, which draws no tabs and no search box, as do `searchableFields` with `userActions.search: false` and '
    + 'the tabs of a grid with any other `element` or none',
  replacement:
    'Name a field the listed object declares, or add the field to the object. Where the grid draws no tabs or no search '
    + 'box, the setting can also be removed. The refusal names the block, the property, the field and the nearest '
    + 'declared name',
  reason:
    'Such a page saved with a warning, and then the server refused the read (400 INVALID_FIELD): the list showed an '
    + 'error in place of its records, on opening when the tab is the default one, on a click for another tab, '
    + 'and at the first search for a search field. Stored metadata is not rewritten or refused at boot; the next save or '
    + 'publish of a page carrying such a name is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no page-field-unknown error; a save or publish of every page the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
