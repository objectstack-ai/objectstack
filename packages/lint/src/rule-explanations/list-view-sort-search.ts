// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';
import { UNPROVISIONED_ANCHOR_CAUSE, UNPROVISIONED_ANCHOR_REMEDY, AGGREGATE_PAIR_ROWS } from './shared.js';

// ── List-view sort and search fields (the SORT and SEARCH axes) ─────────────
// `validate-sortable-fields.ts` and `validate-searchable-fields.ts` resolve a
// list view's `sort` and `searchableFields` against one object index, so the
// two axes share their surfaces, their skips and their storage fact.

/** The objects neither axis can judge. */
const UNJUDGED_OBJECTS =
  'Not judged, so a miss is never a false finding: an object this stack does not define (it may ' +
  'come from another package), an object with no authored field map (an ADR-0015 external object ' +
  'or an introspected datasource)';

/** Which declarations the two axes judge, and where they stop (both write it out). */
const LIST_VIEW_FIELD_SKIPS =
  `${UNJUDGED_OBJECTS}, and a registry-injected system column such as \`created_at\`, ` +
  'which exists at runtime but is never in authored `fields` — whose one question, on an external ' +
  'object, is the matching `*-unprovisioned` warning\'s.';

/**
 * The storage fact behind the two virtual-entry ids (`sort-field-unsortable`,
 * `searchable-field-unsearchable`). The rule files share its verdict clause,
 * `virtualFieldClause()`.
 */
const VIRTUAL_FIELD_STORAGE =
  'A `formula` field\'s value is computed on read and never stored, so no driver materializes a ' +
  'column for it. Virtuality is judged by the spec\'s storage predicate (`isVirtualSearchField`, ' +
  '`SEARCH_VIRTUAL_TYPES`: `formula` alone), the one the REST ingress and the engine read, so the ' +
  'linter and the runtime cannot disagree. `summary` and `autonumber` are not judged: they are ' +
  'stored (the engine maintains the one and assigns the other), and the spec\'s ' +
  '`COMPUTED_VALUE_TYPES` that groups them with `formula` is the write contract, not a storage ' +
  'fact.';

/** What a list view's `searchableFields` becomes at request time (the three search ids). */
const SEARCH_FIELDS_ECHO =
  'A list view\'s `searchableFields` narrows the object\'s searchable set (ADR-0061): clients echo ' +
  'it verbatim as the `$searchFields` override on every toolbar search, and the REST ingress ' +
  '(`assertSearchFieldsAreSearchable`) refuses an entry outside the object\'s allowed set with ' +
  '`400 INVALID_FIELD` — the whole toolbar search, for every role. A `<ListView searchableFields>` ' +
  'prop on a react page is judged by the same core. The object\'s own `searchableFields` is the ' +
  'canonical set.';

export const SORT_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'sort-field-unknown',
  covers: 'why an unknown sort field breaks the whole view',
  paragraphs: [
    'A list view\'s `sort` is the ORDER BY its FIRST fetch carries. A name that is not a field of ' +
      'the bound object is refused at the REST ingress (`assertSortFieldsExist`), not dropped: every ' +
      'load of the view answers `400 INVALID_SORT`, and the cause is an authoring typo made long ' +
      'before. `ListViewSchema.sort` types the name as a bare string, so the parse cannot see it.',
    'The name is judged on its HEAD segment, as the ingress gate judges it, so the two agree about ' +
      'which names are unknown; a dotted name with a known head is `list-view-field-dotted`, ' +
      'because `sort` reaches only the object\'s own columns.',
    'Walked: an object\'s built-in `listViews`, a `defineView` aggregate\'s `list` and `listViews`, a ' +
      'flattened list overlay (a `views[]` entry with `viewKind: \'list\'`, the shape ' +
      '`PUT /api/v1/meta/view` carries) and a ViewItem record\'s `config`. A report\'s ordering and a ' +
      'dashboard widget\'s `sortBy` have no field-name sort to judge here; a flow node\'s `sort` is ' +
      '`flow-read-sort-field-unknown`\'s.',
    LIST_VIEW_FIELD_SKIPS,
  ],
};

export const SORT_FIELD_UNSORTABLE_EXPLANATION: RuleExplanation = {
  rule: 'sort-field-unsortable',
  covers: 'why a formula or `sortable: false` field cannot sort',
  paragraphs: [
    VIRTUAL_FIELD_STORAGE,
    'Measured before the runtime refused it: an ORDER BY over a formula returned \'asc\' and \'desc\' ' +
      'in byte-identical row order, carrying the very values it was asked to order by, unordered, ' +
      'under a success. Both runtime doors now refuse it with `400 INVALID_SORT` — the REST ingress ' +
      '(`assertSortFieldsExist`) and the engine (`assertOrderByIsMaterializable`) — so the declaration ' +
      'breaks the view\'s first fetch, and every fetch after it.',
    'A stored field whose author declared `sortable: false` is refused the same way at the REST ingress ' +
      '(`400 INVALID_SORT`, "a field that declares `sortable: false`"), though a column stands behind it: ' +
      'the key says what the platform offers, so the list header and the Sort picker do not offer it and ' +
      'the Data API does not perform it. Both verdicts are the served sortability projection\'s ' +
      '`sortable: false`, which this rule reads, so it and the door agree. A list view\'s sort and every ' +
      'stored page sort (a block\'s `sort` or `dataSource.sort`, a list page\'s `interfaceConfig.sort`, an ' +
      'app page\'s `record.sort`) are judged. Sort by another field, or remove `sortable: false`.',
    LIST_VIEW_FIELD_SKIPS,
  ],
};

export const SORT_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'sort-field-unprovisioned',
  covers: 'why sorting by an unprovisioned anchor loses the order',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'Measured on a federated object over a real remote table: the ORDER BY reaches the driver, finds ' +
      'no column and is dropped, so \'asc\' and \'desc\' return byte-identical row order under a 200 ' +
      'while the same query on a real column reverses. Unlike the two other sort ids nothing refuses ' +
      'it — the REST ingress and the engine judge only `formula` — so the view\'s first fetch and every ' +
      'fetch after it answer in an arbitrary order, which `limit` / `offset` then slice into an ' +
      'arbitrary page.',
    'Only an undotted name that resolved BECAUSE it is injected is judged: an author-declared column ' +
      'of the same name is one the author vouches for, and a dotted sort name is refused by the ' +
      'ingress gate on its own. The rule is a warning because it cannot see the remote table, only ' +
      'that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};

export const SORT_FIELD_BY_RECORD_ID_EXPLANATION: RuleExplanation = {
  rule: 'sort-field-by-record-id',
  covers: 'why sorting by a linked record looks like no order',
  paragraphs: [
    'A `lookup`, `master_detail`, `user` or `tree` field stores the id of the record it points at, and ' +
      '`sort` orders by the stored value. The list shows the record\'s name in that column, so the rows ' +
      'follow no order a reader can see, and the Console\'s sort button names the field "(by ID)". ' +
      'Nothing refuses it, so this is a warning.',
    'To keep the rows of one linked record together, group the list by the field where the view can group: a ' +
      'grid, a gallery, or a kanban board, which reads one level. No other view reads `grouping`. To order by a name or ' +
      'another value of the linked record, store that value on the object the list shows and sort by it: ' +
      '`sort` reaches only the object\'s own columns, so a path such as `account.name` is no way round. A ' +
      'field that holds several records (`multiple: true`) cannot be grouped by.',
    'Judged on a list view\'s sort and on every stored page sort, a column the platform adds (`owner_id`, ' +
      '`created_by`) included. A field another sort check already reports is not reported twice, and a view that already ' +
      'groups by the field is silent.',
    `${UNJUDGED_OBJECTS}, and a dotted name.`,
  ],
};

export const GRID_AGGREGATION_FIELD_TYPE_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'grid-aggregation-field-type-refused',
  covers: 'why a grouped grid cannot aggregate that field that way',
  paragraphs: [
    'An `object-grid` block\'s `aggregations` (`[{ field, type }]`) are the per-group numbers a grouped ' +
      'grid draws in its group headers, answered by ONE aggregate query on the server. The engine\'s ' +
      '`aggregate` door asks the aggregate × field-type table (`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, ' +
      '`@objectstack/spec/data`) about every pair and refuses one it refuses with `400 INVALID_FIELD`, so ' +
      'such an aggregation breaks the grid\'s grouped load, and every load after it. A grid handed its ' +
      'rows (`data.provider: \'value\'`) groups them in the browser instead and draws a figure the pair ' +
      'cannot mean, `0` for a text sum; the declaration is refused either way.',
    AGGREGATE_PAIR_ROWS,
    'The fix is a field of a type the function accepts, or a function the field accepts. A `formula` ' +
      'field stores no value, whatever its `returnType`, so a total over it has to be STORED, and its fix ' +
      'line reads: Computed on read, the field stores no value: make it a field of its return type with the ' +
      'same `expression` (computed and stored on write) and aggregate that. Counting records is a ' +
      'different question. The block is bound by its `dataSource.object`, else ' +
      '`properties.objectName`; an object this stack does not define, a field that does not resolve, a ' +
      'dotted path, a field two packages define at the same priority, and a field with no declared ' +
      'type (or one outside `FieldType`) are not judged here.',
  ],
};

export const SEARCHABLE_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'searchable-field-unknown',
  covers: 'what a stale searchableFields entry does',
  paragraphs: [
    '`searchableFields` is an array of bare strings on the object and on a list view, so the parse ' +
      'never checks that an entry resolves. The engine tolerates a stale one — `resolveSearchFields` ' +
      'filters the declaration down to fields that exist — and that tolerance hides it: with some ' +
      'entries stale, search scans a narrower set than declared and a record that should match does ' +
      'not; with every entry stale, resolution falls through to the AUTO-DEFAULT set, which the ' +
      'author never wrote.',
    SEARCH_FIELDS_ECHO,
    'A dotted entry is judged too, unlike in other field rules: search matches the field map by exact ' +
      'string, so `owner_id.name` is dropped exactly like a typo.',
    LIST_VIEW_FIELD_SKIPS,
  ],
};

export const SEARCHABLE_FIELD_UNSEARCHABLE_EXPLANATION: RuleExplanation = {
  rule: 'searchable-field-unsearchable',
  covers: 'which searchableFields entries the runtime refuses',
  paragraphs: [
    SEARCH_FIELDS_ECHO,
    // Held equal to `SEARCHABLE_TEXTUAL_TYPES` + `SEARCHABLE_ENUM_TYPES`, and its flag exclusions to
    // `SEARCH_FLAG_EXCLUDED_TYPES`, by the rule's tests.
    'The allowed set is computed by the function the ingress and the engine consult ' +
      '(`resolveSearchFieldResolution`): the object\'s declared `searchableFields` when it declares ' +
      'them, otherwise the AUTO-DEFAULT set — its text-like columns (text / email / phone / url / ' +
      'autonumber / textarea / markdown / select), never a system/audit column or a hidden field, plus ' +
      'every field the object marks `searchable: true`, of any type but `secret` / `password` / ' +
      '`vector`. A `lookup` or `master_detail` column stores only the referenced record\'s id, so the ' +
      'default never picks it and marking it `searchable: true` scans that id, never the title: to ' +
      'search by the related record\'s title, mirror it onto a stored text field and declare that. ' +
      'Declaring `searchableFields` on the object chooses its set explicitly (a field\'s own ' +
      '`searchable` is then not read), and a ' +
      'view then narrows that set, never widens it (ADR-0061). The verdict quotes at most three names ' +
      'of a declared set.',
    VIRTUAL_FIELD_STORAGE,
    'A formula entry is refused on EVERY surface, the object\'s own set included — the REST ingress ' +
      'answers `400 INVALID_FIELD`, the same answer a stale entry gets: measured, it ' +
      'matched 0 rows on driver-memory, and 0 rows with no error on driver-sql. Otherwise, apart ' +
      'from a credential entry, the object\'s own `searchableFields` is existence-only: its declared ' +
      'branch scans any stored column, so a json or lookup column declared there is a narrow choice ' +
      'the engine executes, never an error (a lookup one is the `searchable-field-by-record-id` ' +
      'warning). A system column outside the allowed set is not judged ' +
      'either: its runtime metadata is registry-owned and invisible here.',
    'A `secret` or `password` entry is refused on EVERY surface as well, the object\'s own set ' +
      'included. The engine leaves every credential column out of the set a search scans (ADR-0100), ' +
      'an author-declared one included, and says nothing: a declaration naming one scans a narrower ' +
      'set than written, and one naming only credential fields falls through to the AUTO-DEFAULT ' +
      'set. A list view naming one is refused with `400 INVALID_FIELD` when the object\'s set is the ' +
      'auto-default, which never admits a credential type; when the object declares the entry, the ' +
      'REST ingress admits it and the engine withholds it, so a view naming only credential fields ' +
      'searches the object\'s whole set. Credential types are judged by the spec\'s ' +
      '`isCredentialFieldType`, the predicate the engine\'s credential collector reads, with no ' +
      'better-auth exemption: the read mask spares a better-auth `password`, the search withhold ' +
      'does not. An error, as a formula entry is: the entry can never match, and the narrowing is ' +
      'otherwise silent. The one fix is to drop it — mirroring the value onto a searchable column ' +
      'would publish what the withhold protects.',
  ],
};

export const SEARCHABLE_FIELD_BY_RECORD_ID_EXPLANATION: RuleExplanation = {
  rule: 'searchable-field-by-record-id',
  covers: 'why search by a linked record\'s name finds nothing',
  paragraphs: [
    'A `lookup`, `master_detail`, `user` or `tree` field stores the id of the record it points at, and ' +
      '`search` scans the stored value. So an entry naming one matches a pasted id and never the name the ' +
      'list shows in that column: somebody who types the customer\'s name gets an empty list, which reads ' +
      'as "no such record". The entry is scanned and nothing refuses it, so this is a warning.',
    'To find a record by the name of a linked one, copy that name onto a stored text field of the same ' +
      'object and list that field. A hook keeps the copy current: one on this object when the link is set ' +
      'or changed, one on the related object when it is renamed. Records written past the hooks (a bulk ' +
      'import, direct SQL) need a one-off backfill. A `formula` is no way round: it stores no value and ' +
      'reads this record\'s own fields only. The copy is readable by everybody who may read the field it is ' +
      'kept in, also by those who may not read the related record, so give it the permissions that name needs.',
    'Where the search box is not needed, a filter reaches the related record without a copy: ' +
      '`{ "customer": { "name": { "$icontains": "acme" } } }`. A dotted entry (`customer.name`) is not a ' +
      'search target; it is `searchable-field-unknown`.',
    'Judged on the object\'s own `searchableFields`, on a list view\'s and on a `<ListView searchableFields>` ' +
      'of a react page, a column the platform adds (`owner_id`, `created_by`) included. A list view\'s entry ' +
      'outside the object\'s allowed set is refused at search, and is `searchable-field-unsearchable` instead. ' +
      'A field\'s own `searchable: true` scans the same stored id, and is not judged here.',
    `${UNJUDGED_OBJECTS}, and a field two packages define at the same priority.`,
  ],
};

export const SEARCHABLE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'searchable-field-unprovisioned',
  covers: 'why searching an unprovisioned anchor matches nothing',
  paragraphs: [
    UNPROVISIONED_ANCHOR_CAUSE,
    'Existence says yes — the anchor is a registry-injected column — so the entry survives into the ' +
      'resolved allow-list. On a list view it is echoed as the `$searchFields` override, so every ' +
      'toolbar search on the list scans a column that is empty on every record: it reads as search ' +
      'coverage and matches nothing. On the object\'s own set, search scans it on every record and ' +
      'never matches, so the searchable set is narrower than it declares — and if it is the only ' +
      'entry that resolves, the set scans nothing at all.',
    'Only a name that resolved BECAUSE it is injected is judged: an author-declared column of the ' +
      'same name is one the author vouches for. The rule is a warning because it cannot see the ' +
      'remote table, only that the platform provisions no storage.',
    UNPROVISIONED_ANCHOR_REMEDY,
  ],
};
