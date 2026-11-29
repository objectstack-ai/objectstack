// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the list-view grouping refusal (#38433): a
// `grouping.fields[].field` the schema still accepts but the engine refuses to
// group by, refused at publish and in `os validate` / `build`. Notice only: no
// key is removed and no D2 conversion exists, because the fix is a choice only
// the author can make (which stored field to group by, or a column instead).
export const entry: SemanticMigration = {
  id: 'publish-refuses-list-view-grouping-the-engine-does-not-group-by',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build`: a list view `grouping.fields[].field` '
    + 'naming a multi-valued field (`multiselect`, `checkboxes`, `tags`, or a `multiple` select or reference), a '
    + 'JSON-stored field (`json`, `address`, `composite` and the like) or a `formula` field '
    + '(`list-view-group-field-ungroupable`, also refused by the runtime publish gate on a `view` or `object` write)',
  replacement:
    'Group by a stored single-valued field (a single-valued `select`, a boolean, a single-valued lookup, or a text, '
    + 'number or date field), or show the field as a grid column instead',
  reason:
    'The grouping parses and publishes, then shows nothing: the engine refuses a group header query grouped by such a '
    + 'field (400 INVALID_FIELD), so the view opens on that error and renders no group. Stored metadata is not '
    + 'rewritten or refused at boot. The next publish of a view or object carrying such a grouping is refused with the '
    + 'fix named.',
  acceptanceCriteria:
    'os validate reports no list-view-group-field-ungroupable error; a publish of every view and object the package carries succeeds.',
};
