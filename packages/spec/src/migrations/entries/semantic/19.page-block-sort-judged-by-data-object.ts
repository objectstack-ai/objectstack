// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the page block's sort check reading the object the
// block reads (#44717, the last row of #45391). Notice only: no key is removed
// and no D2 conversion exists, because which field the author meant is a choice
// only they can make.
export const entry: SemanticMigration = {
  id: 'page-block-sort-judged-by-data-object',
  surface:
    'The own `sort` of an `object-grid`, `object-gantt` or `object-map` page block that names its object in '
    + '`data.object` (`data: { provider: \'object\', object }`), in `os validate` / `lint` / `build` and on a page saved '
    + 'or published through the metadata doors: a field that object does not have is `page-field-unknown`, and one that '
    + 'cannot be sorted by is `sort-field-unsortable`, both errors. The same holds for the sort, the columns and the '
    + 'filter of those blocks and of `object-tree` when `staticData` stands beside such a `data`, which they read first',
  replacement:
    'Name a field the object in `data.object` declares, or add the field to that object. To show the rows of '
    + '`staticData`, remove `data`',
  reason:
    'The block reads the object in `data.object`, so the server refused the read (400 INVALID_SORT or INVALID_FIELD) '
    + 'and the block showed an error in place of its records on every load, while the page saved and published. The '
    + 'same name in the same block\'s `columns` was already refused. Stored metadata is not rewritten or refused at '
    + 'boot; the next save or publish of a page carrying such a name is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no page-field-unknown or sort-field-unsortable error; a save or publish of every page the '
    + 'package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
