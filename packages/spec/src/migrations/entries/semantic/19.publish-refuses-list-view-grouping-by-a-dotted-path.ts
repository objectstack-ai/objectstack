// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the dotted list-view grouping refusal (#38654): a
// grid list view's `grouping.fields[].field` written as a dotted path, which the
// schema still accepts but the engine refuses to group by, refused at publish
// and in `os validate` / `build`. Notice only: no key is removed and no D2
// conversion exists, because the fix is a choice only the author can make
// (group by the relation itself, or store the value on the object).
export const entry: SemanticMigration = {
  id: 'publish-refuses-list-view-grouping-by-a-dotted-path',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build`: a `grid` list view (or one with no '
    + '`type`, which defaults to `grid`) whose `grouping.fields[].field` is a dotted path such as `account.name` '
    + '(`list-view-field-dotted`, also refused by the runtime publish gate on a `view` or `object` write). Other '
    + 'list-view kinds are not judged',
  replacement:
    'Group by a field of the object itself: the relation (`account`, one group per related record) when it is a '
    + 'single-valued lookup, or a stored field holding the value, written when the source changes',
  reason:
    'The grouping parses and publishes, then shows nothing: a grid sends its grouping as the group header query, and '
    + 'the engine groups by the object\'s own fields by their bare names, so it refuses a dotted path whatever it '
    + 'ends on (400 INVALID_FIELD) and the grid opens on that error with no group. Stored metadata is not rewritten '
    + 'or refused at boot. The next publish of a view or object carrying such a grid grouping is refused with the '
    + 'fix named.',
  acceptanceCriteria:
    'os validate reports no list-view-field-dotted error; a publish of every view and object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'viewItems', 'objects'] },
};
