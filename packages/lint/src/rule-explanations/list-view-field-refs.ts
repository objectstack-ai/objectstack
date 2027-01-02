// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { AGGREGATE_PAIR_ROWS } from './shared.js';

// ── List-view field references (`validate-list-view-field-refs.ts`) ────────

/** Why a dotted name is judged by its head only (both ids write it out). */
const LIST_VIEW_HEAD_ONLY =
  'A list view declares no ADR-0021 `include`, so it compiles no joins: outside `columns[]` a dotted ' +
  'name in it is judged by its HEAD segment, and its hops are never walked — walking them would bless ' +
  '`owner.name` on a surface whose query doors (projection, filter and sort) all refuse a ' +
  'dotted path by name. A head that does not resolve is `list-view-field-unknown`; a head that ' +
  'resolves, at a position that cannot take a dotted name, is `list-view-field-dotted`.';

export const LIST_VIEW_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'list-view-field-unknown',
  covers: 'what a dangling list-view field reference costs',
  paragraphs: [
    // The positions are held to `listViewWalkedPositions()` by the rule's test.
    'Every field a list view names must be a field of its bound object: its `columns` (and a ' +
      'column\'s `summary` and `prefix`), `hiddenFields`, `fieldOrder`, ' +
      '`grouping` (and a grouping level\'s `orderBy`), `rowColor` and `userFilters`, the keys of its `filter` and of each ' +
      '`userFilters.tabs[].filter`, and every binding inside a `kanban`, `calendar`, `gantt`, ' +
      '`timeline`, `gallery`, `map`, `tree` or `timesheet` block. Nothing resolves the name at render time: the ' +
      'view renders successfully with a blank, empty or wrong result, and nothing else reports the ' +
      'miss. The verdict\'s "Did you mean" names the nearest field the object declares.',
    'An error where the miss changes what the view returns or collapses what it lays out — for ' +
      'example, a filter key, user filter or gantt quick filter matches no record; a column is sent as the ' +
      'projection, where the REST ingress answers `400 INVALID_FIELD`; a grouping level\'s `orderBy` ' +
      'is an operand of the group header query, which the data door refuses the same way; a `kanban.groupByField` ' +
      'collapses every card into one lane; a required date field of a `gantt`, `calendar` or ' +
      '`timeline` leaves nothing to place; a map with no coordinate field plots no marker; a ' +
      '`tree.parentField` flattens the tree; a `gantt.lockField` unfreezes every row and a ' +
      '`gantt.objectField` stops every bar opening its record, and every `timesheet` binding is written ' +
      'into each record a typed cell creates. A warning where one decoration ' +
      'drops and the rest renders — an optional colour, title, tooltip or cover binding, or a stale ' +
      '`hiddenFields` or `fieldOrder` entry, which hides or orders nothing.',
    LIST_VIEW_HEAD_ONLY,
    'Not judged: an object this stack does not define, an object with no readable field map (an ' +
      'external or introspected schema), a hop through a registry-injected system column, a list ' +
      'view bound to a provider other than `object`, and the positions other rules own: `sort` ' +
      '(`sort-field-unknown`), `searchableFields` (`searchable-field-unknown`), the `chart` ' +
      'bindings, action names and `conditionalFormatting` predicates. An ' +
      'unresolvable binding skips the whole list view on `os validate`, `os build` and `os lint`, so one ' +
      'typo yields one finding; the runtime save door refuses it once instead, as `list-view-object-unknown` ' +
      'or, for a write into a package, `list-view-object-outside-closure`.',
  ],
};

export const LIST_VIEW_FIELD_DOTTED_EXPLANATION: RuleExplanation = {
  rule: 'list-view-field-dotted',
  covers: 'which list-view positions take a dotted path, and why',
  paragraphs: [
    LIST_VIEW_HEAD_ONLY,
    'Column: a `columns[]` entry may name one field of a related record, `<lookup>.<field>` ' +
      '(`account.industry`). The query doors refuse a dotted `$select` (`assertProjectionFieldsExist`, ' +
      '`assertProjectionHasNoDottedPaths`, `400 INVALID_FIELD`), and the console sends none: it asks for the ' +
      'lookup, selected and expanded, and reads the value off the related record. The head is a ' +
      'single-valued `lookup` or `master_detail` of the bound object; the tail is a declared field of the ' +
      'object it points at, and not itself a reference. Refused by name: a head that holds several ' +
      'records, a head that points at a user (`sys_user`), a head that is no such reference (a scalar, a ' +
      'structured JSON value), two hops, and a tail the related object does not declare. The tail is not ' +
      'judged when the related object is not in this stack or has no readable field map.',
    'Such a column cannot carry `sortable: true`, a `summary` or `link: true`: a list sorts and aggregates ' +
      'over its own object only, and the link opens the list\'s own record. A platform older than this form ' +
      'fails the whole list on such a column, so an app package that uses it must require this platform ' +
      'version in its `engines`.',
    'Every other position is judged by the verdict of the door its name reaches.',
    'Filter, one served form: a key of the view\'s own `filter` may name one field of a related record, ' +
      '`account.industry`, under the rule of a related column, and the tail may not be a formula field, which ' +
      'has no stored column. Nor may the related object be closed to the data API: with `enable.apiEnabled: false`, ' +
      'or an `enable.apiMethods` that lacks `list`, the server refuses the condition and the whole list with it, so ' +
      'open the object or filter on the bound object itself (not judged when that object is not in this stack). The list sends it as a condition on the related record, never as a dotted name, ' +
      'so it holds in a board, a gallery, a map or a timeline as in a grid: it chooses records, and nothing ' +
      'draws it. Still refused where another reader sends the stored filter as it is written: in `userFilters`, ' +
      'in a `calendar` view (its subscription feed), in a view of `sys_audit_log` (the audit log page), and in a ' +
      'view that a page of the same stack names, in the `dataSource.view` of a block other than `list-view`, in ' +
      'a related list\'s `parentDataSource` or in the page\'s `record`. The platform version to require is the ' +
      'one of a related column.',
    'Filter, every other dotted key: the view\'s `filter`, its `userFilters.tabs[].filter` and ' +
      '`userFilters.fields` are judged by the head\'s class, through the classifier the door ' +
      'itself uses (`classifyDottedFilterHead`). A relation head stores the related record\'s id, ' +
      'not an embedded document; a virtual head is computed on read, so no driver materialises a ' +
      'column; a scalar head stores a single value, with nothing beneath it. No backend serves such ' +
      'a path, so the predicate could only match zero records, and the query is REFUSED ' +
      '(`assertFilterIsMaterializable` and the REST ingress, `400 INVALID_FIELD`) rather than ' +
      'answered with an empty list. A structured or JSON head, an array (`multiple: true`) head, a ' +
      'file head and an unreadable head are served by the door, so they are not reported.',
    'Aggregate: a grouping level\'s `orderBy` is the operand of the `min` / `max` node the group ' +
      'header query orders its groups by. The header query compiles no join, so the data door\'s ' +
      'ingress refuses every dotted operand whatever its head (`assertAggregationFieldsExist`, ' +
      '`400 INVALID_FIELD`), and the grouped view renders no group. A grouping level\'s `field` on a grid ' +
      '(a list view whose `type` is `grid` or absent) is one `groupBy` column of that same query, and the ' +
      'engine groups by the object\'s own fields by their bare names, 0 hops deep: a dotted name the object ' +
      'does not declare is refused whatever its head or leaf (`assertGroupByTargetsAreStored`, ' +
      '`400 INVALID_FIELD`), so `account.name` is refused exactly as `account.tags` is. The same name is ' +
      'refused at a gallery\'s grouping levels and at a kanban board\'s first level (its swimlane): no door ' +
      'fails those views, but both read the name as a flat key of each fetched row, walking no path, so every ' +
      'card lands in one empty group, and the grid of the same grouping could not walk it either. A name with ' +
      'an empty head (`.name`) names no field and is refused alike.',
    'Sort: the server orders by the object\'s own columns, so it refuses a dotted name in `sort` whatever its head ' +
      '(`assertSortFieldsExist`, `400 INVALID_SORT`). A page block then shows an error in place of its records. A list ' +
      'view leaves the entry out of its request, so the rows come in another order while the toolbar still names the ' +
      'sort. Judged on every list view and, under this same id, on every ' +
      'stored page sort: a block\'s `sort` or `dataSource.sort`, a related list\'s `parentDataSource.sort`, a list ' +
      'page\'s `interfaceConfig.sort` and an app page\'s `record.sort`.',
    'Some positions warn. Row colour: the grid reads `rowColor.field` as a flat key ' +
      'of the row, walking no path, so a dotted name colours no row. Name a field of the bound object itself.',
    'Only a grid draws a field of a related record. Every other layout but a gantt reads the name as a flat key of the row, ' +
      'so it warns at `kanban.columns`, `gallery.visibleFields` and `tree.fields`, where the card or the cell shows ' +
      'nothing for it; at `titleField` of a `kanban`, `gallery`, `calendar`, `timeline` or `map` block and at ' +
      '`tree.labelField`, where the record goes by its own name or by none; and at `gallery.coverField` and ' +
      '`map.descriptionField`, which stay empty. A `columns[]` entry warns only where no reader can open the view ' +
      'as a grid: its `type` is another kind and `appearance.allowedVisualizations` does not list `grid`. Show the ' +
      'field in a grid view, offer a grid in `appearance.allowedVisualizations`, or name the whole lookup.',
    'The ways out: at a column, show the whole lookup column instead; at a filter position, ' +
      'filter on a column of the bound object itself, or use the served form above; at a sort, sort by a field of the bound object; at a grouping level whose head is a single-valued ' +
      'relation, group by that relation itself, one group per related record. At any of them, denormalise ' +
      'the value onto the bound object — a stored field, written when the source changes — and name that.',
    'Not judged, because each is read client-side out of the fetched row, where a dotted path ' +
      'walks an embedded record: `gantt.quickFilters[].field`, `gantt.tooltipFields[]` and ' +
      '`gantt.titleField`. Nor are the bindings that place, colour, group or sum a record (a date, a `colorField`, a ' +
      '`groupByField`, `kanban.summarizeField`), `hiddenFields` and `fieldOrder`. Calendar, timeline, gantt and map ' +
      'views do not read grouping, and a board reads no level past its first, so those levels are not judged. An ' +
      'unknown `sort` name is `sort-field-unknown`. An error everywhere but at the positions named above as ' +
      'warning: every other judged position is refused outright by its door, groups every record into one empty group, or is a column the console cannot request.',
  ],
};

export const LIST_VIEW_GROUP_ORDER_UNORDERABLE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-group-order-unorderable',
  covers: 'which fields a grouping level can order its groups by',
  paragraphs: [
    'A grouping level\'s `orderBy` orders its groups by another field\'s value — a period label in time ' +
      'order by its period start. The group header query carries that value per group: the smallest ' +
      '(`min`) for `order: asc`, the largest (`max`) for `desc`. So the field must be one `min` and `max` ' +
      'order the same way on every backend: the aggregate × field-type table (`AGGREGATE_FIELD_TYPE_COMPATIBILITY` ' +
      'in `@objectstack/spec/data`) accepts the numeric, temporal and boolean classes.',
    'It refuses every other type, among them the string classes — text, option values, references and ' +
      '`autonumber` — because two backends order strings by two collations, the virtual `formula`, which ' +
      'stores no column, and the file, structured and vector types. The engine\'s aggregate door (`engine.aggregate`) asks ' +
      'the same table, so such an `orderBy` gets the grouped view\'s header query refused ' +
      '(`400 INVALID_FIELD`) and no group renders. To order text labels, store each label\'s rank in a ' +
      'number field and order by that. Over a `formula`, order by a stored field of its return type ' +
      'carrying the same `expression` (a `date` field for a date formula), and the fix line reads: ' +
      'Computed on read, the field stores no value: make it a field of its return type with the same ' +
      '`expression` (computed and stored on write) and aggregate that. Counting records is a different ' +
      'question.',
    'Not judged: a level whose `orderBy` names its own grouping field (it compiles no node), a field with no ' +
      'declared type, and a declared type outside `FieldType` — the aggregate door judges neither. A name ' +
      'that resolves to nothing is `list-view-field-unknown`; a dotted one is `list-view-field-dotted`.',
  ],
};

export const LIST_VIEW_GROUP_FIELD_UNGROUPABLE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-group-field-ungroupable',
  covers: 'which fields a grid list view can be grouped by',
  paragraphs: [
    'A grid list view sends its grouping to the engine as one aggregate: each grouping level\'s `field` is one ' +
      '`groupBy` column of the group header query. The engine refuses to group by three kinds of field ' +
      '(`400 INVALID_FIELD`), before any database is asked: a multi-valued field (`multiselect`, `checkboxes`, ' +
      '`tags`, or a `multiple` select or reference), a JSON-stored field (`json`, `address`, `composite` and the ' +
      'like), and a `formula` field, which is computed on read and stores no column. A grid grouped by one saves ' +
      'and publishes, then opens on that error and renders no group.',
    'An error, so the publish is refused and `os validate` and `os build` fail. The verdict asks the same spec ' +
      'predicates the engine asks, so it refuses exactly the three storage classes the engine refuses. A dotted ' +
      'name is refused by the engine on another ground, reported as `list-view-field-dotted`. Judged on a list view ' +
      'whose `type` is `grid` or absent (the default is `grid`); any other kind is not judged, because none was ' +
      'measured to send its grouping to the engine: a gallery groups the cards it fetched, and a kanban board ' +
      'keeps drawing its cards when its grouped count read is refused. Not judged either: a name that resolves ' +
      'to nothing (`list-view-field-unknown`) and a field whose type is not readable.',
    'To fix it, show the field as a grid column, or group by a stored single-valued field: a single-valued ' +
      '`select`, a boolean, a single-valued lookup, or a text, number or date field.',
  ],
};

export const LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'list-view-summary-field-type-refused',
  covers: 'which functions a column summary can apply to its field',
  paragraphs: [
    'A list column\'s `summary` is answered on the server, by two aggregate queries: the group header ' +
      'query of a grouped view (one number per group) and the footer\'s whole-set query of a paged grid. ' +
      'Both lower the summary through `COLUMN_SUMMARY_AGGREGATION`: `count_unique` to `count_distinct`, ' +
      '`sum`, `avg`, `min` and `max` by name. The field is `summary.field` on the object form, else the ' +
      'column\'s own `field`. The engine\'s `aggregate` door asks the aggregate × field-type table ' +
      '(`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, `@objectstack/spec/data`) about every pair and refuses one ' +
      'it refuses with `400 INVALID_FIELD`, so the grouped view renders no group and the footer falls ' +
      'back to the page\'s figure, labelled as the page\'s. An ungrouped view whose rows fit one page ' +
      'sends neither query and computes its footer in the browser, where such a pair can still show a ' +
      'whole-set figure (`count_unique` over a multi-select counts distinct lists); once the set ' +
      'outgrows the page or the view is grouped, that figure becomes the page\'s or no group at all, ' +
      'so the declaration is refused whatever the row count.',
    'An `object-grid` page component\'s `properties.columns` carry the same column entry, and a paged ' +
      'grid asks the same footer whole-set query of their summaries, so a grid column\'s `summary` is ' +
      'judged the same way, under this id, and refused when the page is saved. The grid is bound by its ' +
      '`dataSource.object`, else `properties.objectName`; its grouped header numbers come from its ' +
      '`aggregations` (`grid-aggregation-field-type-refused`), not from the column summaries.',
    'A board\'s lane foot statistic, `kanban.summary`, is judged under this id too: a `sum`, `avg`, `min` or ' +
      '`max` is answered by one grouped aggregate over every record of each lane, so the pair is the table\'s ' +
      'row for that function over the field\'s declaration, and a refused pair is reported at ' +
      '`kanban.summary`, as is any of the four over a field of the boolean class (`boolean`, `toggle`), which ' +
      'the board does not aggregate. `count` and `none` compare no value. A refused pair draws no figure at ' +
      'the lane\'s foot.',
    AGGREGATE_PAIR_ROWS,
    'The yes / no counts of a boolean column, `count_true` and `count_false`, lower to `SUM(field)` ' +
      '(booleans aggregate as numbers, so the sum is the number of true cells) and `COUNT(field)`. The ' +
      'door accepts that sum over a number too, where it is a total rather than a count, so these two ' +
      'members are judged by the spec\'s member × field-type table (`COLUMN_SUMMARY_FIELD_TYPES`) and ' +
      'refused, under this id, over anything but a `boolean` or `toggle` field. A null cell is neither ' +
      'true nor false: it is counted by `count_empty`.',
    'The fix is a field of a type the function accepts (`summary: { type, field }` aggregates another ' +
      'field), or a summary the field accepts: `count`, or a filled / empty count, takes any field. ' +
      'A `formula` field stores no value, whatever its `returnType`, so a total over it has to be ' +
      'STORED, and its fix line reads: Computed on read, the field stores no value: make it a field of its ' +
      'return type with the same `expression` (computed and stored on write) and aggregate that. Counting ' +
      'records is a different question. Not judged: ' +
      '`none`, `count` and the four filled / empty members, which compare no value; a field that does ' +
      'not resolve (`list-view-field-unknown`); a dotted name; and a field with no declared type or one ' +
      'outside `FieldType`, which the door does not judge either.',
  ],
};

export const LIST_VIEW_KANBAN_LANE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'list-view-kanban-lane-unknown',
  covers: 'why each kanban lane must name a group field option',
  paragraphs: [
    'A kanban board\'s `lanes` lists the lanes it draws, in order, as stored option values of the field ' +
      'named by `groupByField`. The board puts each card in the lane whose id equals the card\'s value for ' +
      'that field, and a card whose value matches no lane goes to the `Uncategorized` lane.',
    'So a lane spelled as no option has (`inprogress` for `in_progress`, or a label such as `In Progress`) is ' +
      'a lane no card can land in, and every card carrying the value it was meant to name lands in ' +
      '`Uncategorized` instead: the board draws the wrong lanes and puts the wrong cards in them. An error, so ' +
      'the publish is refused and `os validate` and `os build` fail.',
    'Judged against the group field\'s own inline `options`. Not judged: a group field whose options come from a ' +
      'shared `picklist` (its options are the list\'s plus its extensions\'), a group field with no inline ' +
      '`options` (a `boolean` or a lookup, whose lanes are values rather than options), and a `groupByField` ' +
      'that names no field, which is `list-view-field-unknown`.',
    'To fix it, write the option\'s stored `value`, not its label, or drop the entry. To keep cards off the ' +
      'board, filter the view: `lanes` chooses lanes, it does not filter records.',
  ],
};

export const LIST_VIEW_KANBAN_LANE_REPEATED_EXPLANATION: RuleExplanation = {
  rule: 'list-view-kanban-lane-repeated',
  covers: 'why a kanban board lists each lane once',
  paragraphs: [
    'Each `kanban.lanes` entry is the id of one lane. A value listed twice draws two lanes with the same id, ' +
      'so a card carrying that value has two lanes to fall into and a drop has two targets with one name.',
    'Reported at the second entry, with or without the bound object: the rule needs no field map. An error, so ' +
      'the publish is refused and `os validate` and `os build` fail. To fix it, delete the repeated entry.',
  ],
};

export const LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT_EXPLANATION: RuleExplanation = {
  rule: 'list-view-chart-dataset-foreign-object',
  covers: 'why a list view\'s chart must chart the object the list lists',
  paragraphs: [
    'A list view\'s `chart` names a dataset, and the dataset declares its own base `object`. The chart ' +
      'draws that object\'s records: the list view hands the dataset query the dataset name, its ' +
      'dimensions and its measures and nothing else, so neither the list\'s object nor its filter reaches ' +
      'the query. A chart bound to a dataset over another object therefore plots that other object\'s ' +
      'records under this object\'s list, and nothing on the screen says so.',
    'A dataset whose `include` reaches the list\'s object through a relationship is refused too. ' +
      '`include` lists to-one relationships from the dataset\'s base object, so it adds columns to group ' +
      'by and never a second set of rows: a dataset over opportunities that includes their account still ' +
      'counts opportunities. The two object names must be equal.',
    'An error, so the publish is refused (`422`) and `os validate` and `os build` fail. Not judged: a ' +
      'draft save, a dataset that resolves to nothing (`chart-dataset-unknown`), a dataset that declares no ' +
      '`object`, and a list view whose own binding does not resolve.',
    'To fix it, bind a dataset declared over the list\'s object, or move the chart to a list view of the ' +
      'dataset\'s object, or to a dashboard, where a widget names its dataset without a list object.',
  ],
};

/** Which keys a list view's binding is read from, and what stays unjudged (both binding ids write it out). */
const LIST_VIEW_BINDING_SCOPE =
  'One finding per list view, at the key the binding was read from: the view\'s `object`, or a list ' +
  'view\'s own `data.object` where it sets one. The view\'s field references stay unjudged while the ' +
  'binding does not resolve, so a wrong name is reported once per list view rather than once per ' +
  'position. Not judged: a draft save, and a stored view until its next save — the door judges ' +
  'writes only.';

export const LIST_VIEW_OBJECT_OUTSIDE_CLOSURE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-object-outside-closure',
  covers: 'what a package closure holds, and why the view refuses',
  paragraphs: [
    'A view written into a package at the runtime save door is judged against that package\'s ' +
      'closure, never the whole deployment: the package\'s own objects, the objects of the packages its ' +
      'manifest declares in `dependencies`, platform objects, and tenant-authored objects that carry no ' +
      'package. The declared `dependencies` bound what the package MAY reference, so a list view bound ' +
      'to an object outside that closure is not resolvable by declaration — whether the object belongs ' +
      'to a package the manifest never declared or exists nowhere at all, because the closure is all ' +
      'the door can see.',
    'An error, so the publish is refused (`422`): it is the verdict the dataset door gives a base ' +
      'object outside the same closure (`object-reference-unknown`). Judging the view\'s field ' +
      'references against an object the package may not reference would judge the package against the ' +
      'wrong set; declaring the dependency puts the object, and the field judgement with it, inside the ' +
      'closure.',
    LIST_VIEW_BINDING_SCOPE,
    'An object of the view\'s own package that is still a draft is refused under this id too, and the ' +
      'message says so: publish the object before the view, or together with it.',
    'To fix it for any other object, declare a dependency on the package that defines it in the `dependencies` of ' +
      'the written package\'s manifest, or bind the view to an object inside the closure; when the name ' +
      'is a typo, the verdict names the nearest object in reach. A write that names no package is ' +
      'judged against the whole collection instead (`list-view-object-unknown`), and `os validate`, ' +
      '`os build` and `os lint` judge neither: a stack there is one app, and an unresolved binding may ' +
      'be a dependency package\'s object the stack does not carry.',
  ],
};

export const LIST_VIEW_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'list-view-object-unknown',
  covers: 'why the save door can say an object is not published',
  paragraphs: [
    'A view written at the runtime save door with no package named (an overlay write) is judged ' +
      'against the whole collection the deployment serves: every installed package\'s objects, enabled ' +
      'or not, the platform\'s, and the objects published at run time — the same merge the object ' +
      'metadata listing answers from. An object that is still a draft is not among them, unless the same ' +
      'publish carries it. Nothing narrows the collection, so there is no other package for a missing ' +
      'object to come from.',
    'An error, so the publish is refused (`422`): left in, the view would be stored with none of its ' +
      'field references checked and fail only when it renders. The nearest object name rides the ' +
      '`fix:` line, never the verdict, so a stored view\'s verdict does not change when an unrelated ' +
      'write creates an object with a similar name.',
    LIST_VIEW_BINDING_SCOPE,
    'To fix it, bind the view to an object that exists, or publish the object before the ' +
      'view or together with it. Not judged: a write into a package, which is judged against that package\'s closure ' +
      'instead (`list-view-object-outside-closure`); an empty collection, which means the host supplied ' +
      'none, because no deployment serves zero objects; and `os validate`, `os build` and `os lint`, ' +
      'where a stack is one app and an unresolved binding may be a dependency package\'s object the ' +
      'stack does not carry, so the list view is skipped and the binding left to the object-reference ' +
      'checks.',
  ],
};

export const FILTER_FIELD_COMPARISON_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'filter-field-comparison-refused',
  covers: 'which two fields a filter rule can compare',
  paragraphs: [
    'A filter rule compares two fields of one record when its `value` names a field: ' +
      '`{ field: \'left_to_do\', operator: \'greater_than\', value: { $field: \'on_order\' } }`. The query engine ' +
      'compares two stored fields of one kind: a number with a number, text with text, a yes/no with a yes/no, ' +
      'a date with a date, a datetime with a datetime, a time with a time. Any other pair, and any pair with a ' +
      'formula, a file or a list in it, is refused on every read (`400 INVALID_FILTER`), so the list opens on ' +
      'that error.',
    'It converts nothing: 100 JPY is greater than 2 USD to it. So two amounts are refused unless both are in ' +
      'one currency on every record (both in the organization\'s currency, both fixed to one code, or both read ' +
      'the same currency field), and two quantities unless both are in one unit. A plain number is comparable ' +
      'with either. Judged on a list view\'s `filter`, its `userFilters.tabs[]` presets and the filters of a page ' +
      'and its blocks; a filter written as a query condition (a dashboard widget, a report, a dataset) is not.',
    'To fix it, name a stored field of the same kind. For amounts or quantities kept in each record\'s own ' +
      'currency or unit, declare `currencyConfig.homeAmount` and compare the home amount with another amount in ' +
      'the organization\'s currency, or `unitConfig.baseQuantity` and compare the base quantity with a quantity in ' +
      'that same base unit. Two fixed codes, or a fixed currency and the organization\'s, take neither key: ' +
      'declare both the same way, or store one side converted in a field written when its source changes, and ' +
      'compare that. A record where either field is empty never matches an ordering, so give a number that starts ' +
      'empty a default of 0.',
  ],
};
