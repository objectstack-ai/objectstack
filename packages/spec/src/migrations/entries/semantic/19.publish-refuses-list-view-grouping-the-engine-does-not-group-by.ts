// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the list-view grouping refusal (#38433): a grid
// list view's `grouping.fields[].field` the schema still accepts but the engine
// refuses to group by, refused at publish and in `os validate` / `build`. Notice only: no
// key is removed and no D2 conversion exists, because the fix is a choice only
// the author can make (which stored field to group by, or a column instead).
export const entry: SemanticMigration = {
  id: 'publish-refuses-list-view-grouping-the-engine-does-not-group-by',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build`: a `grid` list view (or one with no '
    + '`type`, which defaults to `grid`) whose `grouping.fields[].field` names a multi-valued field (`multiselect`, '
    + '`checkboxes`, `tags`, or a `multiple` select or reference), a JSON-stored field (`json`, `address`, '
    + '`composite` and the like) or a `formula` field (`list-view-group-field-ungroupable`, also refused by the '
    + 'runtime publish gate on a `view` or `object` write). Other list-view kinds are not judged',
  replacement:
    'Group by a stored single-valued field (a single-valued `select`, a boolean, a single-valued lookup, or a text, '
    + 'number or date field), or show the field as a grid column instead',
  reason:
    'The grouping parses and publishes, then shows nothing: a grid sends its grouping as the group header query, '
    + 'which the engine refuses for such a field (400 INVALID_FIELD), so the grid opens on that error and renders no '
    + 'group. Stored metadata is not rewritten or refused at boot. The next publish of a view or object carrying such '
    + 'a grid grouping is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no list-view-group-field-ungroupable error; a publish of every view and object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'viewItems', 'objects'] },
};
