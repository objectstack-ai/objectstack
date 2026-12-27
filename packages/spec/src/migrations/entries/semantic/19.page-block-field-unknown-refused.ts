// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of `page-field-unknown` on a page block's own columns
// and filters (#44030). Notice only: no key is removed and no D2 conversion
// exists, because which field the author meant is a choice only they can make.
export const entry: SemanticMigration = {
  id: 'page-block-field-unknown-refused',
  surface:
    'A page block property that reaches the block\'s read and names a field the bound object does not have '
    + '(`page-field-unknown`, error), in `os validate` / `lint` / `build` and on a page saved or published through '
    + 'the metadata doors. `object-grid`: `columns`, `fields`, `filter`, `searchableFields`, `grouping`, a total in '
    + '`aggregations` under a grouping, a column\'s `summary.field`. `object-metric`: `aggregate.field`, '
    + '`aggregate.groupBy`, `filter`, `drillDown.columns`. `list-view`: `columns`, `filter`, and what its own layout '
    + 'reads by (`grouping` on a grid, `kanban.groupByField`, `calendar.startDateField` / `endDateField`, '
    + '`timesheet.dateField`, `searchableFields`, tab filters). `filter` on `object-kanban`, `object-calendar`, '
    + '`object-gantt`, `object-map`, `object-tree` and `object-timeline`. `element:number`: `field`. '
    + '`record:related_list`: `columns`, `filter`, `relationshipField`, the picker\'s `filter`, '
    + '`parentDataSource.filter`. `record:line_items`: `filter`, `relationshipField`. `record:reference_rail`: '
    + '`relationshipField`. The node\'s `dataSource.filter` on the blocks that read by it. A list page\'s '
    + '`interfaceConfig`: `columns`, `filterBy`, tab filters. An app page\'s `record.filter`. '
    + 'A name only the renderer looks up (a board lane, a card title, a form field) is a warning, '
    + 'and so is the field of a count, which reads none. On a `record:details` section, a `count.field` the object '
    + 'lacks, or one that holds a single value (`page-section-count-not-multi-value`), is an error in '
    + '`os validate` / `lint` / `build` and only an advisory at the page save, because the section still draws',
  replacement:
    'Name a field the object declares, or add the field to the object. The refusal names the block, the property, '
    + 'the field and the nearest declared name',
  reason:
    'Such a page parsed, saved and published, and then the server refused the block\'s read (400 INVALID_FIELD), so '
    + 'the block showed an error in place of its records on every load. A page sort of the same kind was already '
    + 'refused. Stored metadata is not rewritten or refused at boot; the next save or publish of a page carrying '
    + 'such a name is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no page-field-unknown error; a save or publish of every page the package carries succeeds.',
};
