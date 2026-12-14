// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the dotted kanban / gallery grouping refusal
// (#38794), the sequel of the grid one (#38654): a `kanban` board's swimlane
// (`grouping.fields[0].field`) or any `gallery` grouping level written as a
// dotted path, which both renderers read as a flat key of the row, so every
// card lands in one empty group. Notice only: no key is removed and no D2
// conversion exists, because the fix is a choice only the author can make.
export const entry: SemanticMigration = {
  id: 'publish-refuses-kanban-gallery-grouping-by-a-dotted-path',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build`: a `kanban` list view whose first '
    + 'grouping level (`grouping.fields[0].field`, its swimlane) or a `gallery` list view whose any grouping level is '
    + 'a dotted path such as `account.name`, or starts with a dot (`list-view-field-dotted`, also refused by the '
    + 'runtime publish gate on a `view` or `object` write). Calendar, timeline, gantt and map views do not read '
    + 'grouping and are not judged',
  replacement:
    'Group by a field of the object itself: the relation (`account`, one swimlane or group per related record) when '
    + 'it is a single-valued lookup, or a stored field holding the value, written when the source changes',
  reason:
    'The grouping parses and publishes, then groups nothing without a warning: the board and the gallery read the '
    + 'name as a flat key of each fetched record, walking no path, so every card lands in one "Uncategorized" '
    + 'swimlane or one "(empty)" group. A grid of the same grouping is already refused (the engine does not group by '
    + 'a dotted path), so the three kinds now agree. Stored metadata is not rewritten or refused at boot. The next '
    + 'publish of a view or object carrying such a grouping is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no list-view-field-dotted error; a publish of every view and object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'viewItems', 'objects'] },
};
