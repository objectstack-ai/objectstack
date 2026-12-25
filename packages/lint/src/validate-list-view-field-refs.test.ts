// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#14107] A list view's field references, resolved against the bound object.
//
// The fixture below is deliberately ONE list view carrying every position the
// rule walks, so a "clean" assertion is a real statement about the whole
// surface rather than about the two keys a test happened to write. Each
// mutation case names exactly one position and asserts the finding's PATH, not
// only its rule id: a rule that reports the right miss at the wrong path is
// unusable as an edit target (`os lint --json`, Studio's finding renderer).

import { describe, expect, it } from 'vitest';
import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { validateReferenceIntegrity } from './reference-integrity-suite.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  validateListViewFieldRefs as validateListViewFieldRefsUnrecorded,
  LIST_VIEW_FIELD_UNKNOWN,
  LIST_VIEW_FIELD_DOTTED,
  LIST_VIEW_GROUP_ORDER_UNORDERABLE,
  LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED,
  LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT,
  LIST_VIEW_OBJECT_OUTSIDE_CLOSURE,
  LIST_VIEW_OBJECT_UNKNOWN,
  LIST_VIEW_FILTER_FIELD_VIRTUAL,
  listViewWalkedPositions,
  type ListViewFieldRefFinding,
} from './validate-list-view-field-refs.js';
import { SORT_FIELD_UNKNOWN } from './validate-sortable-fields.js';
import { SEARCHABLE_FIELD_UNKNOWN } from './validate-searchable-fields.js';
import { FILTER_FIELD_COMPARISON_REFUSED } from './filter-field-comparison.js';
import { explainRule } from './rule-explanations.js';
import { AGGREGATE_FIELD_TYPE_COMPATIBILITY, FieldType, VIRTUAL_FIELD_AGGREGATE_REMEDY, isMultiValueField } from '@objectstack/spec/data';

// [#22161] Each finding of the two ids is one verdict sentence; the reasoning
// it used to carry is the id's `os explain` entry. Every direct call below
// records what it fired, and the last cases in this file hold each recorded
// verdict to one line of at most 200 characters — every firing variant this
// suite exercises, not a chosen few. Run the whole file: those cases read what
// the cases above fired.
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateListViewFieldRefs: typeof validateListViewFieldRefsUnrecorded = (...args) => {
  const findings = validateListViewFieldRefsUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

type AnyRec = Record<string, unknown>;

const OBJECTS = [
  {
    name: 'duly_task',
    label: 'Task',
    fields: [
      { name: 'title', type: 'text', label: 'Title' },
      { name: 'status', type: 'select', label: 'Status' },
      { name: 'period_key', type: 'text', label: 'Period' },
      { name: 'visible_from', type: 'date', label: 'Visible from' },
      { name: 'due_at', type: 'date', label: 'Due' },
      { name: 'business_unit', type: 'text', label: 'BU' },
      { name: 'estimate', type: 'number', label: 'Estimate' },
      { name: 'lat', type: 'number', label: 'Lat' },
      { name: 'lng', type: 'number', label: 'Lng' },
      { name: 'cover', type: 'image', label: 'Cover' },
      { name: 'parent', type: 'lookup', reference: 'duly_task', label: 'Parent' },
      { name: 'owner', type: 'lookup', reference: 'duly_person', label: 'Owner' },
      // [#14282] The three head shapes the FILTER door treats differently.
      // `payload` is the ruled carve-out (`STRUCTURED_JSON_TYPES`, live on
      // memory and mongodb); `score` is virtual; `tags` is array-valued.
      { name: 'payload', type: 'json', label: 'Payload' },
      { name: 'score', type: 'formula', label: 'Score' },
      { name: 'tags', type: 'text', multiple: true, label: 'Tags' },
      // [#18835] The targets for the four field-naming keys that had no
      // position row, each declared at the type its own `.describe()` names —
      // `allDayField` / `lockField` say "boolean field", `objectField` carries
      // an object api name and `borderColorField` a colour string.
      { name: 'is_all_day', type: 'boolean', label: 'All day' },
      { name: 'is_locked', type: 'boolean', label: 'Locked' },
      { name: 'alert_color', type: 'text', label: 'Alert colour' },
      { name: 'row_object', type: 'text', label: 'Row object' },
    ],
  },
  {
    name: 'duly_person',
    label: 'Person',
    fields: [{ name: 'name', type: 'text', label: 'Name' }],
  },
];

/** Every field-naming position this rule walks, all bound to real fields. */
const FULL_LIST_VIEW: AnyRec = {
  name: 'all',
  type: 'grid',
  data: { provider: 'object', object: 'duly_task' },
  columns: [
    'title',
    { field: 'period_key', summary: { field: 'estimate' }, prefix: { field: 'status' } },
  ],
  filter: [{ field: 'visible_from', operator: 'equals', value: '2026-01-01' }],
  hiddenFields: ['business_unit'],
  fieldOrder: ['title', 'status'],
  grouping: { fields: [{ field: 'business_unit', orderBy: 'due_at' }] },
  rowColor: { field: 'status' },
  userFilters: {
    fields: [{ field: 'status' }],
    tabs: [{ name: 'open', filter: [{ field: 'status', operator: 'equals', value: 'open' }] }],
  },
  kanban: {
    groupByField: 'status',
    summarizeField: 'estimate',
    columns: ['title'],
    titleField: 'title',
    summary: { type: 'sum', field: 'estimate' },
  },
  calendar: {
    startDateField: 'due_at',
    endDateField: 'visible_from',
    titleField: 'title',
    colorField: 'status',
    allDayField: 'is_all_day',
  },
  gantt: {
    startDateField: 'visible_from',
    endDateField: 'due_at',
    titleField: 'title',
    progressField: 'estimate',
    dependenciesField: 'parent',
    colorField: 'status',
    parentField: 'parent',
    typeField: 'status',
    baselineStartField: 'visible_from',
    baselineEndField: 'due_at',
    groupByField: 'business_unit',
    assigneeField: 'owner',
    effortField: 'estimate',
    tooltipFields: ['status', { field: 'business_unit' }],
    quickFilters: [{ field: 'status' }],
    borderColorField: 'alert_color',
    lockField: 'is_locked',
    objectField: 'row_object',
  },
  timeline: {
    startDateField: 'visible_from',
    titleField: 'title',
    endDateField: 'due_at',
    groupByField: 'business_unit',
    colorField: 'status',
  },
  gallery: { coverField: 'cover', titleField: 'title', visibleFields: ['status'] },
  map: {
    latitudeField: 'lat',
    longitudeField: 'lng',
    locationField: 'business_unit',
    titleField: 'title',
    descriptionField: 'status',
  },
  tree: { parentField: 'parent', labelField: 'title', fields: ['status'] },
};

/** Deep-merge one mutation into the full list view. */
function mutate(patch: AnyRec): AnyRec {
  const next: AnyRec = { ...FULL_LIST_VIEW };
  for (const [k, v] of Object.entries(patch)) {
    const base = next[k];
    next[k] = v && typeof v === 'object' && !Array.isArray(v)
      && base && typeof base === 'object' && !Array.isArray(base)
      ? { ...(base as AnyRec), ...(v as AnyRec) }
      : v;
  }
  return next;
}

/** A `defineView` aggregate whose default `list` is the list view given. */
function stackWith(listView: AnyRec, objects: unknown = OBJECTS): AnyRec {
  return {
    name: 'probe',
    objects,
    views: [{ name: 'duly_task', object: 'duly_task', list: listView }],
  };
}

const idsOf = (fs: ListViewFieldRefFinding[]) => fs.map((f) => f.path);

describe('#14107 — the clean surface reports nothing', () => {
  it('every walked position bound to a real field is silent', () => {
    expect(validateListViewFieldRefs(stackWith(FULL_LIST_VIEW))).toEqual([]);
  });

  it('a stack with no views at all is silent', () => {
    expect(validateListViewFieldRefs({ name: 'x', objects: OBJECTS })).toEqual([]);
  });

  it('a non-object input is silent rather than throwing', () => {
    expect(validateListViewFieldRefs(undefined as never)).toEqual([]);
    expect(validateListViewFieldRefs('nope' as never)).toEqual([]);
  });
});

/**
 * The card's own measured table. Each of these five passed `os validate`
 * (`valid: true, warnings: []`) and `os build` (exit 0, `✓ Build complete`) on
 * `@objectstack/cli` 17.2.0 — the reason this card exists.
 *
 * [#18836] At module scope because it is the other half of the coverage the
 * completeness assertion below judges: three positions (`grouping.fields`,
 * `kanban.groupByField`, `gantt.startDateField`) are asserted HERE and nowhere
 * else, so a criterion that read only the sibling table would have to carry a
 * hand-written exemption for them — the kind of constant that rots into the
 * very lie this card is about.
 */
const MEASURED_CASES: Array<[string, AnyRec, string]> = [
  ['columns[].field', { columns: [{ field: 'B2_no_such_field' }] }, 'views[0].list.columns[0].field'],
  [
    'filter[].field',
    { filter: [{ field: 'A8_no_such_field', operator: 'equals', value: 'x' }] },
    'views[0].list.filter[0].field',
  ],
  [
    'grouping.fields[].field',
    { grouping: { fields: [{ field: 'A7_no_such_field' }] } },
    'views[0].list.grouping.fields[0].field',
  ],
  ['kanban.groupByField', { kanban: { groupByField: 'A9_no_such_field' } }, 'views[0].list.kanban.groupByField'],
  ['gantt.startDateField', { gantt: { startDateField: 'B1_no_such_field' } }, 'views[0].list.gantt.startDateField'],
];

describe('#14107 — the card\'s five measured positions', () => {
  for (const [label, patch, path] of MEASURED_CASES) {
    it(`${label} is an error, at a path an author can look up`, () => {
      const findings = validateListViewFieldRefs(stackWith(mutate(patch)));
      expect(idsOf(findings)).toEqual([path]);
      expect(findings[0].rule).toBe(LIST_VIEW_FIELD_UNKNOWN);
      expect(findings[0].severity).toBe('error');
      expect(findings[0].message).toContain('is not a field on object "duly_task"');
      // [#22161] The remedy alone; the verdict's "Did you mean" replaced the field list.
      expect(findings[0].hint).toBe('Name a field that exists on "duly_task", or drop the entry');
    });
  }
});

/**
 * [#18836] A case's asserted finding path, with the fixture's own `views[0].list`
 * prefix and every array index dropped, so it can be compared with a position id.
 */
function casePath(path: string): string {
  return path.replace(/^views\[\d+\]\.list\./, '').replace(/\[\d+\]/g, '');
}

/**
 * [#18836] The `POSITIONS` position a case's asserted finding path names, or
 * `undefined` when the path belongs to one of the rule's hard-coded filter
 * walks — which no table declares, so {@link listViewWalkedPositions} has
 * nothing to derive them from. Those are declared and asserted separately, in
 * {@link HARD_CODED_FILTER_WALKS}.
 *
 * Two arms, because an `entries` position reports at two different paths: at
 * the entry itself when the author wrote a bare field name
 * (`gantt.tooltipFields[0]`) and at its `field` key when they wrote a record
 * (`gantt.tooltipFields[0].field`). The whole path is tried FIRST, so a
 * position whose own key is `field` (`rowColor.field`, and both
 * `columns[].summary.field` / `columns[].prefix.field`) matches itself instead
 * of being truncated to its block.
 */
function positionAsserted(path: string, walked: ReadonlySet<string>): string | undefined {
  const at = casePath(path);
  if (walked.has(at)) return at;
  const entry = at.replace(/\.field$/, '');
  return walked.has(entry) ? entry : undefined;
}

/**
 * [#18836] The rule's two hard-coded filter walks, spelled as
 * {@link casePath} normalises the paths they report at.
 *
 * They are open code, not table rows — `checkListView` calls `checkFilter` on
 * `listView.filter` and on `userFilters.tabs[]` — so the position
 * set derived from the rule cannot reach them, and the completeness assertion
 * below would let their rows be deleted in silence. That is precisely the hole
 * the floor this card replaced DID cover, by counting rows.
 *
 * So they are declared here and asserted EXACTLY: delete one of their rows and
 * the list comes up short; give a third hard-coded walk a row without adding
 * it here and the list comes up long. Together with the derived assertion, every
 * row in both tables is then accounted for by one criterion or the other.
 */
const HARD_CODED_FILTER_WALKS = [
  'filter.field',
  'userFilters.tabs.filter.field',
];

/**
 * Every remaining position, with the severity tier it earns. The table is the
 * readable half of the rule's own POSITIONS table: a position dropped from the
 * rule fails here, and a position added to the rule without a row in either
 * table fails the completeness assertion below — which derives the set of
 * positions from the rule's own tables instead of counting this one's rows.
 */
describe('#14107 — every other walked position', () => {
  const BAD = 'nope_field';
  const cases: Array<[AnyRec, string, 'error' | 'warning']> = [
    [{ columns: [BAD, ...(FULL_LIST_VIEW.columns as unknown[]).slice(1)] }, 'views[0].list.columns[0]', 'error'],
    [
      { columns: [{ field: 'title', summary: { field: BAD } }] },
      'views[0].list.columns[0].summary.field',
      'error',
    ],
    [
      { columns: [{ field: 'title', prefix: { field: BAD } }] },
      'views[0].list.columns[0].prefix.field',
      'warning',
    ],
    [{ hiddenFields: [BAD] }, 'views[0].list.hiddenFields[0]', 'warning'],
    [{ fieldOrder: [BAD] }, 'views[0].list.fieldOrder[0]', 'warning'],
    // [#25786] An operand of the group header query: the aggregate door
    // refuses an unknown column, so no group renders.
    [
      { grouping: { fields: [{ field: 'business_unit', orderBy: BAD }] } },
      'views[0].list.grouping.fields[0].orderBy',
      'error',
    ],
    [{ rowColor: { field: BAD } }, 'views[0].list.rowColor.field', 'warning'],
    [{ userFilters: { fields: [{ field: BAD }] } }, 'views[0].list.userFilters.fields[0].field', 'error'],
    [
      { userFilters: { tabs: [{ name: 'a', filter: [{ field: BAD, operator: 'equals', value: 1 }] }] } },
      'views[0].list.userFilters.tabs[0].filter[0].field',
      'error',
    ],
    [{ kanban: { summarizeField: BAD } }, 'views[0].list.kanban.summarizeField', 'warning'],
    [{ kanban: { columns: [BAD] } }, 'views[0].list.kanban.columns[0]', 'warning'],
    // [#36370] The lane foot statistic: a stale name draws no figure at any
    // lane's foot (the board finds no such field and asks no lane read), the
    // `columns[].summary.field` level.
    [{ kanban: { summary: { type: 'sum', field: BAD } } }, 'views[0].list.kanban.summary.field', 'error'],
    // [#18565] Calendar's level, not the required siblings' — see the row's
    // own note in the rule. The board renders every card; only the title is
    // not the one the author named.
    [{ kanban: { titleField: BAD } }, 'views[0].list.kanban.titleField', 'warning'],
    [{ calendar: { endDateField: BAD } }, 'views[0].list.calendar.endDateField', 'warning'],
    [{ calendar: { titleField: BAD } }, 'views[0].list.calendar.titleField', 'warning'],
    [{ calendar: { colorField: BAD } }, 'views[0].list.calendar.colorField', 'warning'],
    [{ calendar: { startDateField: BAD } }, 'views[0].list.calendar.startDateField', 'error'],
    // [#18835] A declared `allDayField` is absolute — it switches the
    // renderer's own all-day inference off — so a miss un-bands every event.
    // They all still render, at their start time: one decoration.
    [{ calendar: { allDayField: BAD } }, 'views[0].list.calendar.allDayField', 'warning'],
    [{ gantt: { endDateField: BAD } }, 'views[0].list.gantt.endDateField', 'error'],
    [{ gantt: { titleField: BAD } }, 'views[0].list.gantt.titleField', 'error'],
    [{ gantt: { progressField: BAD } }, 'views[0].list.gantt.progressField', 'warning'],
    [{ gantt: { dependenciesField: BAD } }, 'views[0].list.gantt.dependenciesField', 'warning'],
    [{ gantt: { colorField: BAD } }, 'views[0].list.gantt.colorField', 'warning'],
    [{ gantt: { parentField: BAD } }, 'views[0].list.gantt.parentField', 'warning'],
    [{ gantt: { typeField: BAD } }, 'views[0].list.gantt.typeField', 'warning'],
    [{ gantt: { baselineStartField: BAD } }, 'views[0].list.gantt.baselineStartField', 'warning'],
    [{ gantt: { baselineEndField: BAD } }, 'views[0].list.gantt.baselineEndField', 'warning'],
    [{ gantt: { groupByField: BAD } }, 'views[0].list.gantt.groupByField', 'warning'],
    [{ gantt: { assigneeField: BAD } }, 'views[0].list.gantt.assigneeField', 'warning'],
    [{ gantt: { effortField: BAD } }, 'views[0].list.gantt.effortField', 'warning'],
    // [#18835] The three objectui-lifted field bindings, on three different
    // levels — see each row's note in the rule. The stroke is a decoration;
    // the lock is a write guard that fails open; `objectField` makes every row
    // answer the synthetic-row test, so nothing in the chart opens.
    [{ gantt: { borderColorField: BAD } }, 'views[0].list.gantt.borderColorField', 'warning'],
    [{ gantt: { lockField: BAD } }, 'views[0].list.gantt.lockField', 'error'],
    [{ gantt: { objectField: BAD } }, 'views[0].list.gantt.objectField', 'error'],
    [{ gantt: { tooltipFields: [BAD] } }, 'views[0].list.gantt.tooltipFields[0]', 'warning'],
    [
      { gantt: { tooltipFields: [{ field: BAD }] } },
      'views[0].list.gantt.tooltipFields[0].field',
      'warning',
    ],
    [{ gantt: { quickFilters: [{ field: BAD }] } }, 'views[0].list.gantt.quickFilters[0].field', 'error'],
    [{ timeline: { startDateField: BAD } }, 'views[0].list.timeline.startDateField', 'error'],
    [{ timeline: { titleField: BAD } }, 'views[0].list.timeline.titleField', 'error'],
    [{ timeline: { endDateField: BAD } }, 'views[0].list.timeline.endDateField', 'warning'],
    [{ timeline: { groupByField: BAD } }, 'views[0].list.timeline.groupByField', 'warning'],
    [{ timeline: { colorField: BAD } }, 'views[0].list.timeline.colorField', 'warning'],
    [{ gallery: { coverField: BAD } }, 'views[0].list.gallery.coverField', 'warning'],
    [{ gallery: { titleField: BAD } }, 'views[0].list.gallery.titleField', 'warning'],
    [{ gallery: { visibleFields: [BAD] } }, 'views[0].list.gallery.visibleFields[0]', 'warning'],
    [{ map: { latitudeField: BAD } }, 'views[0].list.map.latitudeField', 'error'],
    [{ map: { longitudeField: BAD } }, 'views[0].list.map.longitudeField', 'error'],
    [{ map: { locationField: BAD } }, 'views[0].list.map.locationField', 'error'],
    [{ map: { titleField: BAD } }, 'views[0].list.map.titleField', 'warning'],
    [{ map: { descriptionField: BAD } }, 'views[0].list.map.descriptionField', 'warning'],
    [{ tree: { parentField: BAD } }, 'views[0].list.tree.parentField', 'error'],
    [{ tree: { labelField: BAD } }, 'views[0].list.tree.labelField', 'warning'],
    [{ tree: { fields: [BAD] } }, 'views[0].list.tree.fields[0]', 'warning'],
    // [#34382] Every timesheet binding is written into the records its cells create.
    [{ timesheet: { rowFields: [BAD] } }, 'views[0].list.timesheet.rowFields[0]', 'error'],
    [{ timesheet: { dateField: BAD } }, 'views[0].list.timesheet.dateField', 'error'],
    [{ timesheet: { valueField: BAD } }, 'views[0].list.timesheet.valueField', 'error'],
  ];

  for (const [patch, path, severity] of cases) {
    it(`${path} reports at \`${severity}\``, () => {
      const findings = validateListViewFieldRefs(stackWith(mutate(patch)));
      const mine = findings.filter((f) => f.path === path);
      expect(mine).toHaveLength(1);
      expect(mine[0].severity).toBe(severity);
      expect(mine[0].rule).toBe(LIST_VIEW_FIELD_UNKNOWN);
    });
  }

  // [#18836] The completeness criterion, DERIVED from the rule's own tables.
  //
  // It replaces a `toBeGreaterThanOrEqual` floor over `cases.length`. That
  // floor counted the rows of THIS table, which a position added to the rule
  // never moves — so the second direction the docblock above claimed, "a
  // position added to the rule without a row here", reported nothing at all.
  // That is the direction #18565 came in through: `kanban.titleField` was
  // declared by the schema from #16894 and walked by no position row, and this
  // file stayed green.
  //
  // What it asserts, exactly: every position the rule walks is asserted by a
  // row in one of this file's two tables. A position added to the rule with no
  // row in either is MISSING from the covered set, and the diff names it.
  //
  // ⛔ THIS assertion does not carry the opposite direction on its own.
  // `positionAsserted` answers only with positions the rule CURRENTLY walks, so
  // a row left behind for a position the rule has DROPPED contributes to
  // neither side here and this one stays green. Two other things catch it, both
  // measured: that row's own per-case assertion above stops seeing a finding,
  // which is the first half of the docblock; and the sibling assertion below,
  // where the stale row matches nothing and comes up as an extra.
  //
  // The floor's OWN job — a row silently deleted from a table — is taken over
  // by this assertion and its sibling TOGETHER. The residue is stated here per
  // kind of row rather than left to be discovered, because a criterion that
  // claims a direction it does not cover is the exact defect this card is
  // about. Each one measured on this branch:
  //
  //  - a row for a position no other row covers: deleting it drops the position
  //    from the covered set ⇒ RED here.
  //  - a row for one of the rule's three hard-coded filter walks: outside this
  //    assertion by construction, because those walks are open code and nothing
  //    derives them ⇒ RED in the sibling assertion below, which is why that one
  //    exists.
  //  - one of the two positions asserted TWICE on purpose (`columns` and
  //    `gantt.tooltipFields`: once as a bare name, once as a record with a
  //    `field` key): the surviving row still covers the position, so deleting
  //    either one is ⛔ SILENT — measured, deleting both leaves this file green.
  //    That seam is disclosed, not closed. Closing it means deriving each
  //    `entries` position's two legal forms and demanding a row for both, which
  //    is three rows these tables do not have today.
  const assertedPaths = (): string[] => [
    ...MEASURED_CASES.map(([, , path]) => path),
    ...cases.map(([, path]) => path),
  ];

  it('covers every position the rule walks', () => {
    const walked = listViewWalkedPositions();
    const walkedSet = new Set(walked);
    const covered = assertedPaths()
      .map((path) => positionAsserted(path, walkedSet))
      .filter((position): position is string => position !== undefined);
    expect([...new Set(covered)].sort()).toEqual([...walked].sort());
  });

  // [#18836] The other half of the same account, and the half the derived
  // assertion above structurally cannot reach: every path the two tables assert
  // names either a position the rule walks or one of its declared hard-coded
  // filter walks — nothing else. A set, compared in both directions, which
  // holds three things the completeness assertion does not:
  //
  //  - SHORT ⇒ RED. Delete a filter-walk row and the set loses a member. Every
  //    row measured, one by one. That is exactly the coverage the
  //    row-counting floor had and the derived assertion cannot reach.
  //  - LONG ⇒ RED, measured two ways. Remove one of the declarations
  //    below and the rows outnumber them. Leave a row behind for a position the
  //    rule has DROPPED and it matches neither side, so it arrives here as an
  //    extra — red here as well as in that row's own per-case assertion, which
  //    is how this assertion ends up carrying the direction its sibling above
  //    cannot. A third hard-coded walk given a row without being declared
  //    below lands in the same place by the same comparison.
  it('accounts for every asserted path, as a walked position or a declared filter walk', () => {
    const walkedSet = new Set(listViewWalkedPositions());
    const unaccounted = assertedPaths()
      .filter((path) => positionAsserted(path, walkedSet) === undefined)
      .map(casePath);
    expect([...new Set(unaccounted)].sort()).toEqual([...HARD_CODED_FILTER_WALKS].sort());
  });
});

/**
 * [#18835] The four declared, authorable field-naming keys that had no row in
 * `POSITIONS` at all: `calendar.allDayField` and the three objectui-lifted
 * `gantt` bindings (`borderColorField`, `lockField`, `objectField`). Each was
 * admitted by the schema, walked by nothing, and dropped by the runtime.
 *
 * All four are `.optional()`, and that is deliberately NOT what tiers them —
 * the tier is the consequence, read per key off its own `.describe()` and its
 * renderer (objectui `dda8f3815`). Two land in each tier, and the block below
 * asserts the tiers where they are felt: `validate` / `build`.
 *
 * Each key is pinned SEPARATELY, in both directions. One key proven does not
 * generalise to the other three: they are four different renderer behaviours
 * that happen to share a schema shape.
 */
describe('#18835 — the four keys with no position row', () => {
  const KEYS: Array<[string, (bad: string) => AnyRec, string, 'error' | 'warning', string]> = [
    [
      'calendar.allDayField',
      (v) => ({ calendar: { allDayField: v } }),
      'views[0].list.calendar.allDayField',
      'warning',
      'is_all_day',
    ],
    [
      'gantt.borderColorField',
      (v) => ({ gantt: { borderColorField: v } }),
      'views[0].list.gantt.borderColorField',
      'warning',
      'alert_color',
    ],
    [
      'gantt.lockField',
      (v) => ({ gantt: { lockField: v } }),
      'views[0].list.gantt.lockField',
      'error',
      'is_locked',
    ],
    [
      'gantt.objectField',
      (v) => ({ gantt: { objectField: v } }),
      'views[0].list.gantt.objectField',
      'error',
      'row_object',
    ],
  ];

  for (const [label, patch, path, severity, realField] of KEYS) {
    it(`${label} naming a field that does not exist reports at \`${severity}\``, () => {
      const findings = validateListViewFieldRefs(stackWith(mutate(patch('zz_no_such_field'))));
      expect(idsOf(findings)).toEqual([path]);
      expect(findings[0].rule).toBe(LIST_VIEW_FIELD_UNKNOWN);
      expect(findings[0].severity).toBe(severity);
      expect(findings[0].message).toContain('is not a field on object "duly_task"');
      // [#22161] The remedy alone; the verdict's "Did you mean" replaced the field list.
      expect(findings[0].hint).toBe('Name a field that exists on "duly_task", or drop the entry');
    });

    // The dark half, per key: a real field is silent, so the rows report the
    // MISS and not the key's presence.
    it(`${label} naming a real field ("${realField}") stays silent`, () => {
      expect(validateListViewFieldRefs(stackWith(mutate(patch(realField))))).toEqual([]);
    });

    const arm = severity === 'error' ? 'gates' : 'advises';
    it(`${label} ${arm} \`build\``, () => {
      const normalized = stackWith(mutate(patch('zz_no_such_field')));
      const { errors, advisories } = splitBySeverity(runAuthoringRules('build', { normalized }));
      const gated = errors.some((f) => f.path === path);
      const advised = advisories.some((f) => f.path === path);
      expect([gated, advised]).toEqual(severity === 'error' ? [true, false] : [false, true]);
    });
  }

  it('the reference-integrity suite carries all four', () => {
    // One stack, all four missed at once: the suite reports four findings and
    // not one, so no key rides on a neighbour's row.
    const stack = stackWith(
      mutate({
        calendar: { allDayField: 'zz_a' },
        gantt: { borderColorField: 'zz_b', lockField: 'zz_c', objectField: 'zz_d' },
      }),
    );
    const mine = validateReferenceIntegrity(stack).filter((f) => f.rule === LIST_VIEW_FIELD_UNKNOWN);
    expect(mine.map((f) => f.path).sort()).toEqual([
      'views[0].list.calendar.allDayField',
      'views[0].list.gantt.borderColorField',
      'views[0].list.gantt.lockField',
      'views[0].list.gantt.objectField',
    ]);
  });
});

describe('#14107 — the "did you mean" comes from the shared seam', () => {
  it('a near-miss names the nearest declared field', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate({ kanban: { groupByField: 'statuss' } })));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "status"?');
  });

  it('a name close to nothing carries no suggestion', () => {
    const findings = validateListViewFieldRefs(
      stackWith(mutate({ kanban: { groupByField: 'zzzzzzzzzzzzzzzz' } })),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).not.toContain('Did you mean');
  });
});

/**
 * The recorded dotted-path decision (see the rule's module docblock): the HEAD
 * segment is judged and relationship hops are NOT walked, because a list view
 * compiles no joins and the runtime doors refuse a dotted reference.
 *
 * ⚠️ This block used to pin BOTH halves — the half that reports, and a half
 * that stayed deliberately silent (`owner.name` and `title.x` in `columns`
 * passing clean). #14282 is the card that half was recorded for, and it ruled
 * the other way: those two now report, as {@link LIST_VIEW_FIELD_DOTTED}. The
 * cases were rewritten rather than deleted, so the pair still reads as one
 * decision — what changed is which class each lands in, not whether the rule
 * has an opinion. The `#14282` block below carries the new half in full.
 */
describe('#14107 — dotted paths, HEAD-segment resolution', () => {
  it('a dotted path whose HEAD resolves to nothing is reported', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate({ columns: [{ field: 'ownr.name' }] })));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_UNKNOWN);
    expect(findings[0].message).toContain('"ownr"');
    // The author reads back what they typed, not only the segment judged.
    expect(findings[0].message).toContain('ownr.name');
    // Outside `columns` the verdict says why only the head is judged.
    const key = validateListViewFieldRefs(
      stackWith(mutate({ filter: [{ field: 'ownr.name', operator: 'equals', value: 'x' }] })),
    );
    expect(key.map((f) => f.rule)).toEqual([LIST_VIEW_FIELD_UNKNOWN]);
    expect(key[0].message).toContain('compiles no joins');
  });

  it('outside `columns` and the view\'s own `filter` hops are still NOT walked — a bad LEAF under a good head is not judged as a leaf', () => {
    // `owner` resolves, `duly_person` has no `nope`. Were hops walked, this
    // would be a `field-unknown` on `duly_person`. It is not: the finding is
    // the #14282 dotted class, which never mentions the leaf at all. Two
    // positions judge their leaf: a column (#43828) and a key of the view's
    // own filter (#43834), each in its own `related-*` test file.
    const findings = validateListViewFieldRefs(
      stackWith(mutate({
        userFilters: { element: 'tabs', tabs: [{ name: 't', filter: [{ field: 'owner.nope', operator: 'equals', value: 'x' }] }] },
      })),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_DOTTED);
    expect(findings[0].message).not.toContain('duly_person');
  });
});

/**
 * [#14282] The SECOND finding class: a dotted reference at a position whose
 * name reaches a query door, where that door refuses it by name.
 *
 * The scoping is by DOOR, not by position — see the rule's module note. So
 * this block pins three things and not one: which positions report, which
 * deliberately do not (the measured client-side ones, `gantt.quickFilters`
 * first among them), and that the FILTER positions ask the same
 * `classifyDottedFilterHead` the runtime door asks, rather than refusing what
 * the door serves.
 */
describe('#14282 — a dotted COLUMN that is no related column', () => {
  // [#43828] `<lookup>.<field>` is a column the console can request, so it is
  // no longer refused here; its own cases are in
  // `validate-list-view-field-refs.related-column-43828.test.ts`. Every other
  // dotted column still is, under the same id.
  it('a scalar head is refused: there is no related record to read', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate({ columns: [{ field: 'title.x' }] })));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_DOTTED);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('views[0].list.columns[0].field');
    expect(findings[0].message).toContain('title.x');
    expect(findings[0].hint).toContain('"title"');
  });

  it('the bare-string `columns[]` spelling is judged too', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate({ columns: ['title.x'] })));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_DOTTED);
    expect(findings[0].path).toBe('views[0].list.columns[0]');
  });

  it('a structured/JSON head is reported at a COLUMN even though the filter door serves it', () => {
    // The #8371 carve-out is the FILTER door's: nothing requests a part of a
    // JSON value as a column.
    const findings = validateListViewFieldRefs(stackWith(mutate({ columns: [{ field: 'payload.theme' }] })));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_DOTTED);
  });

  it('an undotted column is untouched by the new class', () => {
    expect(validateListViewFieldRefs(stackWith(FULL_LIST_VIEW))).toEqual([]);
  });
});

describe('#14282 — a dotted key the FILTER door refuses, and the ones it serves', () => {
  const filterOn = (field: string): AnyRec => ({
    filter: [{ field, operator: 'equals', value: 'x' }],
  });

  it('a condition on a field of the related record is served (#43834), one past a user is refused', () => {
    expect(validateListViewFieldRefs(stackWith(mutate(filterOn('owner.name'))))).toEqual([]);
    const findings = validateListViewFieldRefs(stackWith(mutate(filterOn('owner_id.name'))));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_DOTTED);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('views[0].list.filter[0].field');
    expect(findings[0].message).toContain('lookup');
    expect(findings[0].message).toContain('so no backend serves the path');
  });

  it('a virtual head is refused — nothing materialises a column to reach into', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate(filterOn('score.x'))));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('computed');
  });

  it('a plain scalar head is refused — there is nothing beneath it', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate(filterOn('title.x'))));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('single scalar value');
  });

  it('⛔ a structured/JSON head is NOT refused — the #8371 ruling\'s carve-out', () => {
    // Live on driver-memory and driver-mongodb (2 rows in the #8371
    // measurement table). Refusing it at author time would delete a working
    // capability on two of three backends — the exact fail-closed drift the
    // shared classifier exists to prevent.
    expect(validateListViewFieldRefs(stackWith(mutate(filterOn('payload.theme'))))).toEqual([]);
  });

  it('⛔ an array-valued head is NOT refused — a numeric-index path reaches it', () => {
    expect(validateListViewFieldRefs(stackWith(mutate(filterOn('tags.0'))))).toEqual([]);
  });

  // [#16340] A registry-injected head IS judged now: the graph carries the
  // registry's own definition for it, so the classifier reads the same
  // `datetime` the DOOR reads. `assertFilterIsMaterializable` has always
  // refused `created_at.x` with `400 INVALID_FIELD` — the linter was silent
  // only because the type was missing here, which is the miss #16340 closed.
  it('a registry-injected scalar head is refused at a filter, as the door refuses it', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate(filterOn('created_at.x'))));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_DOTTED);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('`datetime` field');
    expect(findings[0].message).toContain('single scalar value');
  });

  it('an injected RELATION head is refused on the same axis as an authored one', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate(filterOn('owner_id.name'))));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('`lookup` field');
    expect(findings[0].message).toContain("stores the related record's id");
  });

  it('⛔ the primary key is NOT refused — the driver provisions it and no table types it', () => {
    // The one injected column with no definition behind it. An unreadable head
    // is what `classifyDottedFilterHead` answers `null` for, and the door
    // serves it, so the linter must not invent a refusal here.
    expect(validateListViewFieldRefs(stackWith(mutate(filterOn('id.x'))))).toEqual([]);
  });

  it('the user-filter tab presets are judged on the same axis', () => {
    const findings = validateListViewFieldRefs(
      stackWith(
        mutate({
          userFilters: {
            fields: [{ field: 'status' }],
            tabs: [{ name: 'open', filter: [{ field: 'parent.title', operator: 'equals', value: 'x' }] }],
          },
        }),
      ),
    );
    expect(idsOf(findings).sort()).toEqual([
      'views[0].list.userFilters.tabs[0].filter[0].field',
    ]);
    expect(findings.every((f) => f.rule === LIST_VIEW_FIELD_DOTTED)).toBe(true);
  });

  it('the position that DECLARES end-user filterable names is judged', () => {
    // objectui folds the resulting conditions into the fetched query
    // (`buildEffectiveFilter`), so these names become filter keys. Its retired
    // sibling `filterableFields` is reported by name instead
    // (`list-view-filterable-fields-retired.test.ts`).
    const findings = validateListViewFieldRefs(
      stackWith(
        mutate({
          userFilters: { fields: [{ field: 'parent.title' }] },
        }),
      ),
    );
    expect(idsOf(findings).sort()).toEqual([
      'views[0].list.userFilters.fields[0].field',
    ]);
    expect(findings.every((f) => f.rule === LIST_VIEW_FIELD_DOTTED)).toBe(true);
  });
});

describe('#14282 — the measured exclusions: positions read CLIENT-SIDE', () => {
  it('⛔ `gantt.quickFilters[].field` accepts a dot-path — the card\'s named exception', () => {
    // Measured, and it went the other way round from the rest of the card.
    // The spec describes the position as "Record field / dot-path", and
    // objectui's `ObjectGantt.tsx` applies these filters IN MEMORY over the
    // already-fetched rows, resolving each through a walker that splits on `.`
    // and steps through the record object (`resolveFilterKey`). No query door
    // is involved, so nothing refuses it.
    const findings = validateListViewFieldRefs(
      stackWith(mutate({ gantt: { quickFilters: [{ field: 'owner.name' }] } })),
    );
    expect(findings).toEqual([]);
  });

  it('the head of a gantt quick filter is STILL judged for existence (#14107 is untouched)', () => {
    const findings = validateListViewFieldRefs(
      stackWith(mutate({ gantt: { quickFilters: [{ field: 'ownr.name' }] } })),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_FIELD_UNKNOWN);
  });

  it('⛔ `gantt.tooltipFields[]` accepts a dot-path — read through `resolvePath`', () => {
    const findings = validateListViewFieldRefs(
      stackWith(mutate({ gantt: { tooltipFields: ['owner.name', { field: 'parent.title' }] } })),
    );
    expect(findings).toEqual([]);
  });

  it('⛔ a binding that places, colours or groups a record stays unjudged', () => {
    // Very likely still wrong (the gantt scalars read `record[field]` flat),
    // but "likely wrong" is not a verdict a gate may invent. The bindings that
    // SHOW a field (card lists, titles, the cover) were measured since and warn:
    // `validate-list-view-field-refs.related-column-43828.test.ts`.
    const findings = validateListViewFieldRefs(
      stackWith(
        mutate({
          kanban: { groupByField: 'owner.name' },
          calendar: { allDayField: 'owner.name' },
          // [#18835] The four positions this card adds are in POSITIONS and
          // deliberately NOT in DOTTED_AXIS, which is what "a position added to
          // the surface map does not silently acquire a dotted verdict nobody
          // measured" means in practice. Pinned here so the default is a
          // decision rather than an omission.
          gantt: {
            borderColorField: 'owner.name',
            lockField: 'owner.name',
            objectField: 'owner.name',
          },
          tree: { parentField: 'owner.name' },
          // [#38654] `grouping.fields` left this list: a grid sends it to the
          // aggregate door, so it is judged there (its pins live in
          // `validate-list-view-field-refs.group-field-38433.test.ts`).
          hiddenFields: ['owner.name'],
          fieldOrder: ['owner.name'],
        }),
      ),
    );
    expect(findings).toEqual([]);
  });

  it('a `columns[]` entry\'s nested summary/prefix are unjudged for dotted paths too', () => {
    const findings = validateListViewFieldRefs(
      stackWith(
        mutate({
          columns: [{ field: 'title', summary: { field: 'owner.name' }, prefix: { field: 'parent.title' } }],
        }),
      ),
    );
    expect(findings).toEqual([]);
  });
});

describe('#14282 — the class does not disturb its neighbours', () => {
  it('the skips still win over the dotted verdict', () => {
    // An object this stack does not define: no graph, no verdict of any kind.
    const stack = stackWith(
      mutate({ data: { provider: 'object', object: 'sys_elsewhere' }, columns: [{ field: 'owner.name' }] }),
    );
    expect(validateListViewFieldRefs(stack)).toEqual([]);
  });

  it('`sort[]` keeps its owner — an unknown name there is not judged here', () => {
    // A dotted name whose head resolves is this rule's warning (#43828), in
    // `validate-list-view-field-refs.related-column-43828.test.ts`.
    for (const field of ['nope', 'ownr.name']) {
      expect(validateListViewFieldRefs(stackWith(mutate({ sort: [{ field, order: 'asc' }] })))).toEqual([]);
    }
  });

  it('the two classes carry DIFFERENT rule ids, so one can be suppressed alone', () => {
    const findings = validateListViewFieldRefs(
      stackWith(mutate({ columns: [{ field: 'ownr.name' }, { field: 'title.x' }] })),
    );
    expect(findings.map((f) => f.rule)).toEqual([LIST_VIEW_FIELD_UNKNOWN, LIST_VIEW_FIELD_DOTTED]);
  });

  it('the dotted class gates `validate` and `build`, like the rest of the error tier', () => {
    const stack = stackWith(mutate({ columns: [{ field: 'title.x' }] }));
    for (const command of ['validate', 'build'] as const) {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: stack }));
      expect(errors.map((e) => e.rule)).toContain(LIST_VIEW_FIELD_DOTTED);
    }
  });

  it('the reference-integrity suite carries the new class too', () => {
    const stack = stackWith(mutate({ columns: [{ field: 'title.x' }] }));
    const findings = validateReferenceIntegrity(stack);
    expect(findings.some((f) => f.rule === LIST_VIEW_FIELD_DOTTED)).toBe(true);
  });
});

describe('#14107 — the skips', () => {
  it('skips a list view bound to an object this stack does not define', () => {
    const stack = stackWith(mutate({ data: { provider: 'object', object: 'sys_elsewhere' } }));
    expect(validateListViewFieldRefs(stack)).toEqual([]);
  });

  it('skips an object that declares no readable field map', () => {
    const external = [{ name: 'duly_task', label: 'Task', external: true }];
    expect(validateListViewFieldRefs(stackWith(mutate({ columns: ['nope'] }), external))).toEqual([]);
  });

  it('skips a registry-injected system column', () => {
    const findings = validateListViewFieldRefs(stackWith(mutate({ columns: ['created_at'] })));
    expect(findings).toEqual([]);
  });

  it('skips a list view whose provider is not `object`', () => {
    // A `value` source: the one non-`object` provider a list view can still
    // bind (the `api` arm is retired, and `schema` is form-only).
    const stack = stackWith(mutate({ data: { provider: 'value', items: [] }, columns: ['nope'] }));
    expect(validateListViewFieldRefs(stack)).toEqual([]);
  });

  it('one bad object yields ZERO findings here, not one per position', () => {
    // `validate-object-references` owns the object name; this rule must not
    // repeat the same typo once per field position.
    const stack = stackWith(mutate({ data: { provider: 'object', object: 'duly_taskk' } }));
    expect(validateListViewFieldRefs(stack)).toEqual([]);
  });
});

describe('#14107 — every list-view rung the sort/search twins walk', () => {
  const bad = { columns: [{ field: 'nope' }] };

  it('objects[].listViews.<key>', () => {
    const stack = {
      name: 'p',
      objects: [{ ...OBJECTS[0], listViews: { all: mutate(bad) } }, OBJECTS[1]],
    };
    expect(idsOf(validateListViewFieldRefs(stack))).toEqual([
      'objects[0].listViews.all.columns[0].field',
    ]);
  });

  it('views[].list', () => {
    expect(idsOf(validateListViewFieldRefs(stackWith(mutate(bad))))).toEqual([
      'views[0].list.columns[0].field',
    ]);
  });

  it('views[].listViews.<key>', () => {
    const stack = {
      name: 'p',
      objects: OBJECTS,
      views: [{ name: 'duly_task', object: 'duly_task', listViews: { open: mutate(bad) } }],
    };
    expect(idsOf(validateListViewFieldRefs(stack))).toEqual([
      'views[0].listViews.open.columns[0].field',
    ]);
  });

  it('views[] flattened list overlay (#9313)', () => {
    const stack = {
      name: 'p',
      objects: OBJECTS,
      views: [{ ...mutate(bad), name: 'all', object: 'duly_task', viewKind: 'list' }],
    };
    expect(idsOf(validateListViewFieldRefs(stack))).toEqual(['views[0].columns[0].field']);
  });

  it('views[].config ViewItem record (#10001)', () => {
    const stack = {
      name: 'p',
      objects: OBJECTS,
      views: [{ name: 'all', object: 'duly_task', viewKind: 'list', config: mutate(bad) }],
    };
    expect(idsOf(validateListViewFieldRefs(stack))).toEqual(['views[0].config.columns[0].field']);
  });
});

describe('#14107 — no double-reporting with the two axes that already have owners', () => {
  it('`sort` stays with validate-sortable-fields', () => {
    const stack = stackWith(mutate({ sort: [{ field: 'nope', order: 'asc' }] }));
    expect(validateListViewFieldRefs(stack)).toEqual([]);
    expect(validateReferenceIntegrity(stack).map((f) => f.rule)).toContain(SORT_FIELD_UNKNOWN);
  });

  it('`searchableFields` stays with validate-searchable-fields', () => {
    const stack = stackWith(mutate({ searchableFields: ['nope'] }));
    expect(validateListViewFieldRefs(stack)).toEqual([]);
    expect(validateReferenceIntegrity(stack).map((f) => f.rule)).toContain(SEARCHABLE_FIELD_UNKNOWN);
  });
});

describe('#14107 — wired into the reference-integrity suite', () => {
  it('the suite reports the finding on a whole-stack run', () => {
    const stack = stackWith(mutate({ kanban: { groupByField: 'A9_no_such_field' } }));
    expect(validateReferenceIntegrity(stack).map((f) => f.rule)).toContain(LIST_VIEW_FIELD_UNKNOWN);
  });

  it('and on a `view` per-write publish snapshot (#9313 axis)', () => {
    const stack = {
      objects: OBJECTS,
      views: [{ ...mutate({ kanban: { groupByField: 'A9_no_such_field' } }), name: 'all', object: 'duly_task', viewKind: 'list' }],
    };
    const findings = validateReferenceIntegrity(stack, { runtimeWriteType: 'view' });
    expect(findings.map((f) => f.rule)).toContain(LIST_VIEW_FIELD_UNKNOWN);
  });
});

/**
 * The card's binding acceptance criterion, pinned end-to-end rather than
 * inferred from the registry entry (the #14148 precedent): the measured
 * positions must fail `validate` AND `build`. `build` is the publish gate and
 * is where these currently ship, so a validate-only fix was not acceptable —
 * and nothing else in this file would notice if the suite entry's `commands`
 * were narrowed later.
 */
describe('#14107 acceptance — the measured positions gate `validate` AND `build`', () => {
  const limbs: Array<[string, AnyRec]> = [
    ['columns[].field', { columns: [{ field: 'B2_no_such_field' }] }],
    ['filter[].field', { filter: [{ field: 'A8_no_such_field', operator: 'equals', value: 'x' }] }],
    ['grouping.fields[].field', { grouping: { fields: [{ field: 'A7_no_such_field' }] } }],
    ['kanban.groupByField', { kanban: { groupByField: 'A9_no_such_field' } }],
    ['gantt.startDateField', { gantt: { startDateField: 'B1_no_such_field' } }],
  ];

  for (const command of ['validate', 'build'] as const) {
    for (const [label, patch] of limbs) {
      it(`${label} fails \`${command}\``, () => {
        const normalized = stackWith(mutate(patch));
        const { errors } = splitBySeverity(runAuthoringRules(command, { normalized }));
        expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_FIELD_UNKNOWN);
      });
    }

    it(`the clean list view passes \`${command}\``, () => {
      const { errors, advisories } = splitBySeverity(
        runAuthoringRules(command, { normalized: stackWith(FULL_LIST_VIEW) }),
      );
      expect([...errors, ...advisories].filter((f) => f.rule === LIST_VIEW_FIELD_UNKNOWN)).toEqual([]);
    });
  }

  it('a warning-tier position advises rather than gates', () => {
    const normalized = stackWith(mutate({ hiddenFields: ['nope'] }));
    const { errors, advisories } = splitBySeverity(runAuthoringRules('build', { normalized }));
    expect(errors.map((f) => f.rule)).not.toContain(LIST_VIEW_FIELD_UNKNOWN);
    expect(advisories.map((f) => f.rule)).toContain(LIST_VIEW_FIELD_UNKNOWN);
  });
});

describe('[#22161] one-line verdicts — list-view-field-unknown, list-view-field-dotted', () => {
  const CONVERTED = [LIST_VIEW_FIELD_UNKNOWN, LIST_VIEW_FIELD_DOTTED];
  const filterOn = (field: string): AnyRec => ({ filter: [{ field, operator: 'equals', value: 'x' }] });
  const only = (patch: AnyRec) => {
    const findings = validateListViewFieldRefs(stackWith(mutate(patch)));
    expect(findings).toHaveLength(1);
    return findings[0]!.message;
  };

  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => CONVERTED.includes(f.rule));
    // The coverage control first: both ids fired; the unknown id plain and on
    // a dotted head; the dotted id at a column and at the filter door,
    // for each head class the filter door refuses.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...CONVERTED].sort());
    const unknown = converted.filter((f) => f.rule === LIST_VIEW_FIELD_UNKNOWN);
    expect(unknown.some((f) => f.message.includes('(the head of "'))).toBe(true);
    expect(unknown.some((f) => !f.message.includes('(the head of "'))).toBe(true);
    const dotted = converted.filter((f) => f.rule === LIST_VIEW_FIELD_DOTTED);
    for (const arm of ['a dotted column starts at a', "it stores the related record's id", 'computed on read', '(a single scalar value)']) {
      expect(dotted.some((f) => f.message.includes(arm)), arm).toBe(true);
    }
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('reads as one sentence per arm', () => {
    expect(only({ kanban: { groupByField: 'statuss' } })).toBe(
      'groupByField "statuss" is not a field on object "duly_task". Did you mean "status"?',
    );
    expect(only({ columns: [{ field: 'ownr.name' }] })).toBe(
      'columns[0].field "ownr" is not a field on object "duly_task". Did you mean "owner"? (the head of ' +
        '"ownr.name")',
    );
    expect(only(filterOn('ownr.name'))).toBe(
      'filter key "ownr" is not a field on object "duly_task". Did you mean "owner"? (the head of ' +
        '"ownr.name": a list view compiles no joins)',
    );
    expect(only({ columns: [{ field: 'title.x' }] })).toBe(
      'columns[0].field "title.x" starts at "title", of type `text`: a dotted column starts at a ' +
        '`lookup` or `master_detail`',
    );
    expect(only(filterOn('owner_id.name'))).toBe(
      'filter key "owner_id.name" is a dotted path whose head "owner_id" is a `lookup` field on "duly_task" ' +
        "(it stores the related record's id), so no backend serves the path (400 INVALID_FIELD)",
    );
    expect(only(filterOn('score.x'))).toBe(
      'filter key "score.x" is a dotted path whose head "score" is a `formula` field on "duly_task" ' +
        '(computed on read, never stored), so no backend serves the path (400 INVALID_FIELD)',
    );
    expect(only(filterOn('title.x'))).toBe(
      'filter key "title.x" is a dotted path whose head "title" is a `text` field on "duly_task" (a ' +
        'single scalar value), so no backend serves the path (400 INVALID_FIELD)',
    );
  });

  it('`os explain` carries what the verdicts no longer say', () => {
    const facts: Record<string, string[]> = {
      [LIST_VIEW_FIELD_UNKNOWN]: [
        'renders successfully with a blank, empty or wrong result',
        '`kanban.groupByField`',
        '`gantt.lockField`',
        '`gantt.objectField`',
        '`sort-field-unknown`',
        '`searchable-field-unknown`',
        'one typo yields one finding',
      ],
      [LIST_VIEW_FIELD_DOTTED]: [
        'ADR-0021 `include`',
        '`assertProjectionFieldsExist`',
        '`<lookup>.<field>`',
        '`rowColor.field`',
        '`classifyDottedFilterHead`',
        '`assertFilterIsMaterializable`',
        'could only match zero records',
        '`gantt.quickFilters[].field`',
        '`gantt.tooltipFields[]`',
      ],
      // The two binding verdicts carry their reasoning only here: the closure's
      // limbs and which door judges which snapshot.
      [LIST_VIEW_OBJECT_OUTSIDE_CLOSURE]: [
        'declares in `dependencies`',
        'platform objects',
        '`object-reference-unknown`',
        '`list-view-object-unknown`',
        'a draft save',
      ],
      [LIST_VIEW_OBJECT_UNKNOWN]: [
        'the whole collection the deployment serves',
        'no deployment serves zero objects',
        '`list-view-object-outside-closure`',
        'a draft save',
      ],
    };
    for (const [rule, list] of Object.entries(facts)) {
      const entry = explainRule(rule);
      expect(entry, `no \`os explain ${rule}\` entry`).toBeDefined();
      const text = entry!.paragraphs.join('\n');
      for (const fact of list) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
    }
    // Why only the head is judged is one text under both ids.
    const headOnly = explainRule(LIST_VIEW_FIELD_DOTTED)!.paragraphs[0]!;
    expect(explainRule(LIST_VIEW_FIELD_UNKNOWN)!.paragraphs).toContain(headOnly);
  });

  it('the explanation names every position the rule walks', () => {
    // The explanation module imports nothing, so its position list is held to
    // the rule's own derived set: every walked block or key, and the two
    // positions nested in a `columns[]` entry.
    const text = explainRule(LIST_VIEW_FIELD_UNKNOWN)!.paragraphs[0]!;
    const names = new Set(
      listViewWalkedPositions().map((position) => {
        const parts = position.split('.');
        return parts[0] === 'columns' && parts.length > 1 ? parts[1]! : parts[0]!;
      }),
    );
    expect(names.size).toBeGreaterThan(10);
    for (const name of names) expect(text, name).toContain(`\`${name}\``);
  });
});

/**
 * [#25786] `grouping.fields[].orderBy` reaches a door — the group header
 * query's `min` / `max` node, executed by `engine.aggregate` — so all three of
 * that door's verdicts are this position's: the name resolves, it is not a
 * dotted path, and `min` / `max` over its declared type is a pair the
 * aggregate × field-type table accepts.
 */
describe('[#25786] a grouping level ordered by another field', () => {
  const ordered = (orderBy: string, extra: AnyRec = {}): AnyRec => ({
    grouping: { fields: [{ field: 'business_unit', orderBy, ...extra }] },
  });
  const findingsFor = (patch: AnyRec) => validateListViewFieldRefs(stackWith(mutate(patch)));

  it.each([
    ['a date field', 'due_at'],
    ['a number field', 'estimate'],
    ['a boolean field', 'is_locked'],
    ['a registry-injected datetime column', 'created_at'],
  ])('orders by %s — silent', (_label, orderBy) => {
    expect(findingsFor(ordered(orderBy))).toEqual([]);
    expect(findingsFor(ordered(orderBy, { order: 'desc' }))).toEqual([]);
  });

  it.each([
    ['text', 'title', 'min'],
    ['select', 'status', 'min'],
    ['lookup', 'owner', 'max'],
  ])('a `%s` field is unorderable — `error`, naming the refused pair, at the level\'s `orderBy`', (type, orderBy, fn) => {
    const findings = findingsFor(ordered(orderBy, fn === 'max' ? { order: 'desc' } : {}));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(LIST_VIEW_GROUP_ORDER_UNORDERABLE);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('views[0].list.grouping.fields[0].orderBy');
    expect(findings[0].message).toContain(`is a \`${type}\` field, and \`${fn}\` over it is refused`);
  });

  it('a virtual `formula` field carries the spec\'s store-it remedy, not the generic one', () => {
    const [finding, ...rest] = findingsFor(ordered('score'));
    expect(rest).toEqual([]);
    expect(finding.rule).toBe(LIST_VIEW_GROUP_ORDER_UNORDERABLE);
    expect(finding.hint).toBe(VIRTUAL_FIELD_AGGREGATE_REMEDY);
    // A group order asks `min` / `max`: the stored answer is a field of the formula's RETURN type
    // (a `date` field for a date formula), never `number` for every formula.
    expect(finding.hint).toContain('a field of its return type');
  });

  it('a dotted `orderBy` is refused at the data door\'s ingress, whatever its head', () => {
    const findings = findingsFor(ordered('owner.name'));
    expect(findings.map((f) => [f.rule, f.path, f.severity])).toEqual([
      [LIST_VIEW_FIELD_DOTTED, 'views[0].list.grouping.fields[0].orderBy', 'error'],
    ]);
    expect(findings[0].message).toContain('the group header query\'s aggregation refuses it');
    // A head that resolves to nothing is the unknown class, as everywhere.
    expect(findingsFor(ordered('ownr.name')).map((f) => f.rule)).toEqual([LIST_VIEW_FIELD_UNKNOWN]);
  });

  it('ordering by its own grouping field compiles no node — nothing is judged at `orderBy`', () => {
    // A text grouping field ordering by itself is the default, not a `min` over text.
    expect(findingsFor(ordered('business_unit'))).toEqual([]);
    // And a dangling grouping field is reported ONCE, at `field`.
    const dangling = findingsFor({ grouping: { fields: [{ field: 'nope_field', orderBy: 'nope_field' }] } });
    expect(idsOf(dangling)).toEqual(['views[0].list.grouping.fields[0].field']);
  });

  it('a field with no declared type, or a type outside `FieldType`, is not judged — the door judges neither', () => {
    // `id` is driver-provisioned: the graph knows it and has no type for it.
    expect(findingsFor(ordered('id'))).toEqual([]);
    const objects = [{ ...OBJECTS[0], fields: [...OBJECTS[0].fields, { name: 'rank_raw', type: 'integer', label: 'Rank' }] }, OBJECTS[1]];
    expect(validateListViewFieldRefs(stackWith(mutate(ordered('rank_raw')), objects))).toEqual([]);
  });

  it('every level is judged, each at its own index', () => {
    const findings = findingsFor({
      grouping: { fields: [{ field: 'status', orderBy: 'estimate' }, { field: 'business_unit', orderBy: 'title' }] },
    });
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [LIST_VIEW_GROUP_ORDER_UNORDERABLE, 'views[0].list.grouping.fields[1].orderBy'],
    ]);
  });

  for (const command of ['validate', 'build'] as const) {
    it(`an unorderable \`orderBy\` fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: stackWith(mutate(ordered('title'))) }));
      expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_GROUP_ORDER_UNORDERABLE);
    });
  }

  it('reaches the runtime save door through the reference-integrity suite', () => {
    const findings = validateReferenceIntegrity(stackWith(mutate(ordered('title'))), { runtimeWriteType: 'view' });
    expect(findings.map((f) => f.rule)).toContain(LIST_VIEW_GROUP_ORDER_UNORDERABLE);
  });

  it('`os explain` carries the reasoning, and the verdict is one line', () => {
    const entry = explainRule(LIST_VIEW_GROUP_ORDER_UNORDERABLE);
    expect(entry, 'no `os explain` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    for (const fact of ['`min`', '`max`', 'collation', '`formula`', 'rank in a number field']) {
      expect(text, fact).toContain(fact);
    }
    for (const f of fired.filter((x) => x.rule === LIST_VIEW_GROUP_ORDER_UNORDERABLE)) {
      expect(f.hint).not.toContain('\n');
      expect(f.hint.length, f.hint).toBeLessThanOrEqual(200);
    }
  });
});

// [#22161] Slice 16: the `fix:` lines. The unknown id prints its remedy alone
// (the verdict's "Did you mean" names the nearest field, so the object's field
// list is no longer appended); the dotted id prints one remedy line per door,
// in the doors' own words, and what a denormalised field is moves to the
// explanation.
describe('[#22161] one-line fixes — list-view-field-unknown, list-view-field-dotted', () => {
  const CONVERTED = [LIST_VIEW_FIELD_UNKNOWN, LIST_VIEW_FIELD_DOTTED];
  const filterOn = (field: string): AnyRec => ({ filter: [{ field, operator: 'equals', value: 'x' }] });
  const onlyHint = (patch: AnyRec) => {
    const findings = validateListViewFieldRefs(stackWith(mutate(patch)));
    expect(findings).toHaveLength(1);
    return findings[0]!.hint;
  };

  it('every `fix:` line the cases above fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => CONVERTED.includes(f.rule));
    // Coverage control: the unknown id plain and on a dotted head; the dotted
    // id at a column and at the filter door.
    const unknown = converted.filter((f) => f.rule === LIST_VIEW_FIELD_UNKNOWN);
    expect(unknown.some((f) => f.message.includes('(the head of "'))).toBe(true);
    expect(unknown.some((f) => !f.message.includes('(the head of "'))).toBe(true);
    const dotted = converted.filter((f) => f.rule === LIST_VIEW_FIELD_DOTTED);
    expect(dotted.some((f) => f.message.includes('a dotted column starts at a'))).toBe(true);
    expect(dotted.some((f) => f.message.includes('so no backend serves the path'))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      expect(f.hint, f.rule).not.toContain('Fields on');
    }
  });

  it('reads as one remedy per arm', () => {
    expect(onlyHint({ kanban: { groupByField: 'statuss' } })).toBe(
      'Name a field that exists on "duly_task", or drop the entry',
    );
    expect(onlyHint({ columns: [{ field: 'title.x' }] })).toBe(
      'Show the whole column "title", or denormalise the value onto "duly_task" and name that',
    );
    expect(onlyHint(filterOn('owner_id.name'))).toBe(
      'Filter on a column of "duly_task" itself, or denormalise the value onto "duly_task" and name that',
    );
  });

  it('`os explain` carries what the `fix:` lines no longer say', () => {
    expect(explainRule(LIST_VIEW_FIELD_UNKNOWN)!.paragraphs.join('\n')).toContain('"Did you mean"');
    const dotted = explainRule(LIST_VIEW_FIELD_DOTTED)!.paragraphs.join('\n');
    for (const fact of ['a stored field, written when the source changes', 'show the whole lookup column instead', 'filter on a column of the bound object itself']) {
      expect(dotted, fact).toContain(fact);
    }
  });
});

// [#26719] A list view's chart bound to a dataset declared over ANOTHER object
// than the one the list view lists. Measured at the save door before the rule
// landed: such a view saved and published 200 with no advisory.
describe('[#26719] a list-view chart bound to a dataset over another object', () => {
  const DATASETS = [
    // Over the list's own object.
    {
      name: 'duly_task_metrics',
      object: 'duly_task',
      dimensions: [{ name: 'status', field: 'status' }],
      measures: [{ name: 'task_count', aggregate: 'count' }],
    },
    // Over another object.
    {
      name: 'duly_person_metrics',
      object: 'duly_person',
      dimensions: [{ name: 'name', field: 'name' }],
      measures: [{ name: 'person_count', aggregate: 'count' }],
    },
    // Over `duly_task`, reaching `duly_person` through the declared `owner`
    // relationship.
    {
      name: 'duly_task_by_owner',
      object: 'duly_task',
      include: ['owner'],
      dimensions: [{ name: 'owner_name', field: 'owner.name' }],
      measures: [{ name: 'task_count', aggregate: 'count' }],
    },
  ];
  const chartOn = (dataset: string, extra: AnyRec = {}): AnyRec => ({
    name: 'by_status',
    type: 'chart',
    data: { provider: 'object', object: 'duly_task' },
    columns: ['title'],
    chart: { chartType: 'bar', dataset, dimensions: ['status'], values: ['task_count'] },
    ...extra,
  });
  const withDatasets = (stack: AnyRec): AnyRec => ({ ...stack, datasets: DATASETS });
  const rulesOf = (fs: Array<{ rule: string }>) => fs.map((f) => f.rule);

  it('REFUSES a dataset over another object — `error`, at `chart.dataset`, naming the view, the dataset and both objects', () => {
    const findings = validateListViewFieldRefs(withDatasets(stackWith(chartOn('duly_person_metrics'))));
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f).toMatchObject({
      severity: 'error',
      rule: LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT,
      path: 'views[0].list.chart.dataset',
    });
    expect(f.where).toContain('duly_task');
    for (const name of ['"duly_person_metrics"', '"duly_person"', '"duly_task"']) {
      expect(f.message, name).toContain(name);
    }
    expect(f.hint).not.toContain('\n');
    expect(f.hint.length, f.hint).toBeLessThanOrEqual(200);
  });

  it('CONTROL — a chart over a dataset on the list\'s own object reports nothing', () => {
    expect(validateListViewFieldRefs(withDatasets(stackWith(chartOn('duly_task_metrics'))))).toEqual([]);
  });

  it('REFUSES a dataset that reaches the list\'s object only through a declared relationship', () => {
    // A `duly_person` list charting a dataset over `duly_task` that includes
    // `owner`: the chart still counts tasks.
    const listView = chartOn('duly_task_by_owner', { data: { provider: 'object', object: 'duly_person' }, columns: ['name'] });
    const findings = validateListViewFieldRefs(withDatasets(stackWith(listView)));
    expect(rulesOf(findings)).toEqual([LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT]);
    expect(findings[0].message).toContain('"duly_task_by_owner" over object "duly_task"');
  });

  it('…while the same dataset under the `duly_task` list is that object\'s own', () => {
    expect(validateListViewFieldRefs(withDatasets(stackWith(chartOn('duly_task_by_owner'))))).toEqual([]);
  });

  it.each([
    ['objects[].listViews.<key>', { objects: [{ ...OBJECTS[0], listViews: { by_status: chartOn('duly_person_metrics', { data: undefined }) } }, OBJECTS[1]] }, 'objects[0].listViews.by_status.chart.dataset'],
    ['views[].listViews.<key>', { objects: OBJECTS, views: [{ name: 'duly_task', object: 'duly_task', listViews: { by_status: chartOn('duly_person_metrics') } }] }, 'views[0].listViews.by_status.chart.dataset'],
    ['a flattened list overlay', { objects: OBJECTS, views: [{ ...chartOn('duly_person_metrics'), name: 'duly_task.by_status', object: 'duly_task', viewKind: 'list' }] }, 'views[0].chart.dataset'],
    ['a ViewItem record', { objects: OBJECTS, views: [{ name: 'duly_task.by_status', object: 'duly_task', viewKind: 'list', config: chartOn('duly_person_metrics') }] }, 'views[0].config.chart.dataset'],
  ])('walks %s', (_label, stack, path) => {
    const findings = validateListViewFieldRefs(withDatasets(stack as AnyRec));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([[LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT, path]]);
  });

  it('judges the list view\'s own `data.object` binding, which wins over its container\'s', () => {
    // A built-in list view of `duly_task` retargeted to `duly_person`: the
    // person dataset is its own, the task dataset is foreign.
    const retargeted = (dataset: string) => ({
      objects: [{ ...OBJECTS[0], listViews: { people: chartOn(dataset, { data: { provider: 'object', object: 'duly_person' }, columns: ['name'] }) } }, OBJECTS[1]],
    });
    expect(validateListViewFieldRefs(withDatasets(retargeted('duly_person_metrics')))).toEqual([]);
    expect(rulesOf(validateListViewFieldRefs(withDatasets(retargeted('duly_task_metrics'))))).toEqual([
      LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT,
    ]);
  });

  it('is silent where another verdict owns the case: an unknown dataset, a dataset with no `object`, an unresolved binding', () => {
    expect(validateListViewFieldRefs(withDatasets(stackWith(chartOn('no_such_dataset'))))).toEqual([]);
    const objectless = { ...stackWith(chartOn('loose_metrics')), datasets: [{ name: 'loose_metrics', measures: [] }] };
    expect(validateListViewFieldRefs(objectless)).toEqual([]);
    const unbound = stackWith(chartOn('duly_person_metrics', { data: { provider: 'object', object: 'sys_elsewhere' } }));
    expect(validateListViewFieldRefs(withDatasets(unbound))).toEqual([]);
  });

  it('judges an object that declares no readable field map — the verdict reads object NAMES only', () => {
    const external = [{ name: 'duly_task', label: 'Task', external: true }, OBJECTS[1]];
    const findings = validateListViewFieldRefs(withDatasets(stackWith(chartOn('duly_person_metrics'), external)));
    expect(rulesOf(findings)).toEqual([LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT]);
  });

  for (const command of ['validate', 'build'] as const) {
    it(`fails \`${command}\``, () => {
      const { errors } = splitBySeverity(
        runAuthoringRules(command, { normalized: withDatasets(stackWith(chartOn('duly_person_metrics'))) }),
      );
      expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT);
    });
  }

  describe('at the runtime save door', () => {
    // [#26847] The door also resolves the chart's `dimensions` / `values`
    // against the bound dataset (`validateChartBindings`), so each probe
    // selects names its dataset declares: the foreign object is the only
    // thing wrong with it.
    const OWN_SELECTION: Record<string, AnyRec> = {
      duly_task_metrics: { dimensions: ['status'], values: ['task_count'] },
      duly_person_metrics: { dimensions: ['name'], values: ['person_count'] },
    };
    const doorChart = (dataset: string, extra: AnyRec = {}): AnyRec => {
      const view = chartOn(dataset, extra);
      return { ...view, chart: { ...(view.chart as AnyRec), ...OWN_SELECTION[dataset] } };
    };
    const SCOPE = { packageId: 'com.qa.gap', dependencies: [] as string[] };
    const owned = (o: AnyRec, pkg: string) => ({ ...o, _packageId: pkg });
    const objects = [owned(OBJECTS[0], 'com.qa.gap'), owned(OBJECTS[1], 'com.other.app')];
    const datasets = [owned(DATASETS[0], 'com.qa.gap'), owned(DATASETS[1], 'com.other.app')];
    const item = (dataset: string): AnyRec => ({
      name: 'duly_task.by_status',
      object: 'duly_task',
      viewKind: 'list',
      label: 'By status',
      config: doorChart(dataset),
    });
    const write = (dataset: string) =>
      runRuntimeAuthoringRules({ type: 'view', item: item(dataset), context: { objects, datasets }, packageScope: SCOPE });

    it('REFUSES a view written into one package bound to a dataset over another package\'s object', () => {
      const result = write('duly_person_metrics');
      expect(rulesOf(result.errors)).toEqual([LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT]);
      expect(result.errors[0].path).toMatch(/chart\.dataset$/);
    });

    it('CONTROL — the same view bound to a dataset over its own object is admitted', () => {
      const result = write('duly_task_metrics');
      expect(result.errors).toEqual([]);
    });

    // The `object` door: an object's built-in list views ride the object write.
    // A minimal object the object door's own rules admit, so the control's
    // empty `errors` speaks for this rule alone.
    const doorTask = owned({
      name: 'duly_task',
      label: 'Task',
      sharingModel: 'private',
      fields: [
        { name: 'title', type: 'text', label: 'Title' },
        { name: 'status', type: 'text', label: 'Status' },
      ],
    }, 'com.qa.gap');
    const writeObject = (dataset: string) =>
      runRuntimeAuthoringRules({
        type: 'object',
        item: { ...doorTask, listViews: { by_status: doorChart(dataset, { data: undefined }) } },
        context: { objects: [doorTask, objects[1]], datasets },
        packageScope: SCOPE,
      });

    it('REFUSES an object write whose built-in list view charts a dataset over another package\'s object', () => {
      const result = writeObject('duly_person_metrics');
      expect(rulesOf(result.errors)).toEqual([LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT]);
      expect(result.errors[0].path).toMatch(/listViews\.by_status\.chart\.dataset$/);
    });

    it('CONTROL — the same object write charting a dataset over itself is admitted', () => {
      const result = writeObject('duly_task_metrics');
      expect(result.errors).toEqual([]);
    });
  });

  it('`os explain` carries the reasoning, the relationship answer included', () => {
    const entry = explainRule(LIST_VIEW_CHART_DATASET_FOREIGN_OBJECT);
    expect(entry, 'no `os explain` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    for (const fact of ['base `object`', '`include`', 'to-one relationships', 'a draft save', '`chart-dataset-unknown`', 'dashboard']) {
      expect(text, fact).toContain(fact);
    }
  });
});

/**
 * [#32449] `columns[].summary` reaches `engine.aggregate` through the grouped
 * header query and the footer's whole-set query, both lowered off
 * `COLUMN_SUMMARY_AGGREGATION`, so a summary whose function the aggregate door
 * refuses over the aggregated field's declaration is refused at authoring —
 * by the door's own verdict, one pin per refused family and one accepted
 * control per family.
 */
describe('[#32449] a column summary whose function the aggregate door refuses', () => {
  const SUMMARY_OBJECTS = [
    {
      ...OBJECTS[0],
      fields: [
        ...OBJECTS[0].fields,
        { name: 'labels', type: 'tags', label: 'Labels' },
        { name: 'watchers', type: 'lookup', reference: 'duly_person', multiple: true, label: 'Watchers' },
        { name: 'rate', type: 'percent', label: 'Rate' },
        { name: 'closed_at', type: 'datetime', label: 'Closed' },
      ],
    },
    OBJECTS[1],
  ];
  const withColumns = (...columns: unknown[]) =>
    validateListViewFieldRefs(stackWith(mutate({ columns: ['title', ...columns] }), SUMMARY_OBJECTS));
  const refused = (fs: ListViewFieldRefFinding[]) => fs.filter((f) => f.rule === LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED);

  it.each([
    ['sum / avg over a non-numeric field', { field: 'title', summary: 'sum' }, '"sum" over "title" (`text`)'],
    ['sum / avg over a non-numeric field (object form, another field)', { field: 'estimate', summary: { type: 'avg', field: 'due_at' } }, '"avg" over "due_at" (`date`)'],
    ['min / max over a string-class field', { field: 'status', summary: 'min' }, '"min" over "status" (`select`)'],
    ['min / max over a reference', { field: 'owner', summary: 'max' }, '"max" over "owner" (`lookup`)'],
    ['count_unique over a JSON-stored field', { field: 'payload', summary: 'count_unique' }, '"count_unique" over "payload" (`json`)'],
    ['count_unique over a multi-option field', { field: 'labels', summary: 'count_unique' }, '"count_unique" over "labels" (`tags`)'],
    ['count_unique over a multi-value declaration', { field: 'watchers', summary: 'count_unique' }, '"count_unique" over "watchers" (`lookup` with `multiple: true`)'],
  ])('refuses %s — `error`, at the column\'s `summary`', (_family, column, words) => {
    const findings = withColumns(column);
    expect(findings.map((f) => [f.rule, f.path, f.severity])).toEqual([
      [LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED, 'views[0].list.columns[1].summary', 'error'],
    ]);
    expect(findings[0].message).toContain(`summary ${words} is refused by the aggregate door`);
    expect(findings[0].message).toContain('400 INVALID_FIELD');
  });

  it('accepts what the door accepts: booleans for sum / avg (ruled), a date for min / max, scalars for count_unique', () => {
    expect(refused(withColumns(
      { field: 'is_locked', summary: 'sum' },
      { field: 'is_all_day', summary: 'avg' },
      { field: 'due_at', summary: 'min' },
      { field: 'closed_at', summary: { type: 'max' } },
      { field: 'estimate', summary: 'sum' },
      { field: 'rate', summary: 'avg' },
      { field: 'title', summary: 'count_unique' },
      { field: 'status', summary: 'count_unique' },
    ))).toEqual([]);
  });

  it('`sum` over a `percent` is refused — a rate does not add — and `formula` carries the store-it remedy', () => {
    const [onRate] = refused(withColumns({ field: 'rate', summary: 'sum' }));
    expect(onRate.hint).toBe('Point "sum" at a numeric field that adds (not a percent), or aggregate "rate" with one its `percent` type accepts: count, count_unique, avg, min, max.');
    const [onFormula] = refused(withColumns({ field: 'score', summary: 'avg' }));
    expect(onFormula.hint).toBe(VIRTUAL_FIELD_AGGREGATE_REMEDY);
  });

  it('names the summaries the declaration accepts, read off the door\'s verdict', () => {
    const [onText] = refused(withColumns({ field: 'title', summary: 'max' }));
    expect(onText.hint).toBe('Point "max" at a numeric, date/time or boolean field, or aggregate "title" with one its `text` type accepts: count, count_unique.');
    const [onMulti] = refused(withColumns({ field: 'watchers', summary: 'count_unique' }));
    expect(onMulti.hint).toBe('Point "count_unique" at a field that stores one scalar value, or aggregate "watchers" with one its `lookup` with `multiple: true` declaration accepts: count.');
    // [#32449] The fix line names ColumnSummary members only — never the function `count_distinct`, which the
    // schema refuses there. That holds for the spec's one virtual-field sentence (`VIRTUAL_FIELD_AGGREGATE_REMEDY`)
    // too, printed verbatim on every surface: it names no count by an aggregate spelling, so every hint is held.
    const own = fired.filter((x) => x.rule === LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED);
    expect(own.length).toBeGreaterThan(5);
    expect(own.some((f) => f.hint === VIRTUAL_FIELD_AGGREGATE_REMEDY), 'the virtual-field hint is among them').toBe(true);
    for (const f of own) expect(f.hint, f.hint).not.toContain('count_distinct');
    // `os explain` holds that sentence verbatim, for the summary and for the group order that prints it too.
    for (const rule of [LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED, LIST_VIEW_GROUP_ORDER_UNORDERABLE]) {
      expect(explainRule(rule)?.paragraphs.join('\n'), rule).toContain(VIRTUAL_FIELD_AGGREGATE_REMEDY);
    }
  });

  it('judges nothing that compares no value: none, count and the four derived members, over any field', () => {
    for (const summary of ['none', 'count', 'count_filled', 'count_empty', 'percent_filled', 'percent_empty']) {
      expect(refused(withColumns({ field: 'payload', summary }, { field: 'title', summary: { type: summary } })), summary).toEqual([]);
    }
  });

  it('[#35702] refuses the boolean yes / no counts over anything but a boolean — the door would answer a total', () => {
    expect(refused(withColumns(
      { field: 'is_locked', summary: 'count_true' },
      { field: 'title', summary: { type: 'count_false', field: 'is_all_day' } },
    ))).toEqual([]);
    for (const [column, words] of [
      [{ field: 'estimate', summary: 'count_true' }, '"count_true" over "estimate" (`number`)'],
      [{ field: 'is_locked', summary: { type: 'count_false', field: 'title' } }, '"count_false" over "title" (`text`)'],
    ] as const) {
      const findings = withColumns(column);
      expect(findings.map((f) => [f.rule, f.path, f.severity])).toEqual([
        [LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED, 'views[0].list.columns[1].summary', 'error'],
      ]);
      expect(findings[0].message).toContain(`summary ${words} is a true / false count`);
      expect(findings[0].hint).toMatch(/^Point "count_(true|false)" at a boolean or toggle field/);
    }
    // Every declared `FieldType`: refused exactly where the spec's member table refuses.
    for (const member of ['count_true', 'count_false']) {
      for (const type of FieldType.options) {
        const objects = [{ name: 'duly_task', label: 'Task', fields: [{ name: 'probe', type, label: 'Probe' }] }];
        const findings = refused(validateListViewFieldRefsUnrecorded(stackWith({ data: { provider: 'object', object: 'duly_task' }, columns: [{ field: 'probe', summary: member }] }, objects)));
        expect(findings.length, `${member} over ${type}`).toBe(type === 'boolean' || type === 'toggle' ? 0 : 1);
      }
    }
    // Unjudgeable stays unjudged: an unknown field is the existence rule's, a dotted path is skipped.
    expect(refused(withColumns({ field: 'title', summary: { type: 'count_true', field: 'owner.name' } }))).toEqual([]);
  });

  it('skips what it cannot judge: an unknown field (the existence rule\'s), a dotted path, no declared type, a type outside `FieldType`', () => {
    expect(withColumns({ field: 'title', summary: { type: 'sum', field: 'nope_field' } }).map((f) => [f.rule, f.path])).toEqual([
      [LIST_VIEW_FIELD_UNKNOWN, 'views[0].list.columns[1].summary.field'],
    ]);
    expect(refused(withColumns({ field: 'title', summary: { type: 'sum', field: 'owner.name' } }))).toEqual([]);
    expect(refused(withColumns({ field: 'id', summary: 'sum' }))).toEqual([]);
    const objects = [{ ...SUMMARY_OBJECTS[0], fields: [...SUMMARY_OBJECTS[0].fields, { name: 'rank_raw', type: 'integer', label: 'Rank' }] }, OBJECTS[1]];
    expect(refused(validateListViewFieldRefs(stackWith(mutate({ columns: [{ field: 'rank_raw', summary: 'sum' }] }), objects)))).toEqual([]);
  });

  it('agrees with the table and `isMultiValueField` on every summary member over every declared `FieldType`', () => {
    const MEMBER_FN: Record<string, string> = { sum: 'sum', avg: 'avg', min: 'min', max: 'max', count_unique: 'count_distinct' };
    for (const [member, fn] of Object.entries(MEMBER_FN)) {
      for (const type of FieldType.options) {
        for (const multiple of [false, true]) {
          const objects = [{ name: 'duly_task', label: 'Task', fields: [{ name: 'probe', type, label: 'Probe', ...(multiple ? { multiple } : {}) }] }];
          const findings = refused(validateListViewFieldRefsUnrecorded(stackWith({ data: { provider: 'object', object: 'duly_task' }, columns: [{ field: 'probe', summary: member }] }, objects)));
          const accepted = (AGGREGATE_FIELD_TYPE_COMPATIBILITY as Record<string, readonly string[]>)[fn].includes(type)
            && !(fn === 'count_distinct' && isMultiValueField({ type, multiple }));
          expect(findings.length, `${member} over ${type}${multiple ? ' (multiple)' : ''}`).toBe(accepted ? 0 : 1);
        }
      }
    }
  });

  it('walks every list-view rung: an object\'s built-in list view too', () => {
    const stack = {
      name: 'probe',
      objects: [{ ...SUMMARY_OBJECTS[0], listViews: { all: { columns: [{ field: 'title', summary: 'avg' }] } } }, OBJECTS[1]],
    };
    expect(refused(validateListViewFieldRefs(stack)).map((f) => f.path)).toEqual(['objects[0].listViews.all.columns[0].summary']);
  });

  for (const command of ['validate', 'build'] as const) {
    it(`a refused summary fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, {
        normalized: stackWith(mutate({ columns: [{ field: 'title', summary: 'sum' }] }), SUMMARY_OBJECTS),
      }));
      expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED);
    });
  }

  it('reaches the runtime save door through the reference-integrity suite (a view write and an object write)', () => {
    const stack = stackWith(mutate({ columns: [{ field: 'status', summary: 'max' }] }), SUMMARY_OBJECTS);
    for (const runtimeWriteType of ['view', 'object'] as const) {
      const findings = validateReferenceIntegrity(stack, { runtimeWriteType });
      expect(findings.map((f) => f.rule), runtimeWriteType).toContain(LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED);
    }
  });

  it('the longest declaration spelling (`multiple: true`) leaves room for ordinary names within 200 characters', () => {
    const objects = [{ name: 'duly_task', label: 'Task', fields: [{ name: 'opportunity_watchers_list', type: 'lookup', reference: 'duly_person', multiple: true, label: 'W' }] }, OBJECTS[1]];
    const [f] = refused(validateListViewFieldRefs(stackWith({ data: { provider: 'object', object: 'duly_task' }, columns: [{ field: 'opportunity_watchers_list', summary: 'count_unique' }] }, objects)));
    expect(f.message.length, f.message).toBeLessThanOrEqual(200);
    expect(f.hint.length, f.hint).toBeLessThanOrEqual(200);
  });

  it('`os explain` carries the reasoning, and every verdict fired is one line of at most 200 characters', () => {
    const entry = explainRule(LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED);
    expect(entry, 'no `os explain` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    for (const fact of ['`COLUMN_SUMMARY_AGGREGATION`', '`count_unique` to `count_distinct`', '`AGGREGATE_FIELD_TYPE_COMPATIBILITY`', '`400 INVALID_FIELD`', 'boolean and toggle', 'collation', '`multiple: true`', 'STORED', 'fit one page', 'whatever the row count']) {
      expect(text, fact).toContain(fact);
    }
    const mine = fired.filter((x) => x.rule === LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED);
    expect(mine.length).toBeGreaterThan(5);
    for (const f of mine) {
      for (const line of [f.message, f.hint]) {
        expect(line).not.toContain('\n');
        expect(line.length, line).toBeLessThanOrEqual(200);
      }
    }
  });
});

/**
 * [#36370, #36520] `kanban.summary`, the lane foot statistic: `sum`, `avg`,
 * `min` and `max` over the field they aggregate are judged by the aggregate ×
 * field-type table's row for that function, the verdict `columns[].summary`
 * asks, less the spec's boolean class; `count` and `none` compare no value.
 */
describe('[#36370] the lane foot statistic of a board', () => {
  const withSummary = (summary: unknown) =>
    validateListViewFieldRefs(stackWith(mutate({ kanban: { summary } }))).filter(
      (f) => f.rule === LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED,
    );

  it('refuses a sum over a text field, at `kanban.summary`, with the count as the way out', () => {
    const findings = withSummary({ type: 'sum', field: 'title' });
    expect(findings.map((f) => [f.path, f.severity])).toEqual([['views[0].list.kanban.summary', 'error']]);
    expect(findings[0].message).toContain('summary "sum" over "title" (`text`) totals no number');
    expect(findings[0].hint).toContain("summary: { type: 'count' }");
  });

  it('refuses a sum over a formula the same way the column summary does (the field stores no value)', () => {
    expect(withSummary({ type: 'sum', field: 'score' })).toHaveLength(1);
  });

  it('refuses a sum over a boolean, which the aggregate table admits but the board does not add', () => {
    const findings = withSummary({ type: 'sum', field: 'is_locked' });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('summary "sum" over "is_locked" (`boolean`) totals no number');
    // A toggle is the same true / false class: refused at the same place.
    const objects = [{ name: 'duly_task', label: 'Task', fields: [{ name: 'probe', type: 'toggle', label: 'Probe' }] }];
    const toggle = validateListViewFieldRefsUnrecorded(
      stackWith({ data: { provider: 'object', object: 'duly_task' }, type: 'kanban', columns: ['probe'], kanban: { groupByField: 'probe', summary: { type: 'sum', field: 'probe' } } }, objects),
    ).filter((f) => f.rule === LIST_VIEW_SUMMARY_FIELD_TYPE_REFUSED);
    expect(toggle.map((f) => [f.path, f.severity])).toEqual([['views[0].list.kanban.summary', 'error']]);
    expect(toggle[0].message).toContain('(`toggle`) totals no number');
  });

  it('[#36520] judges avg, min and max by their own rows, less the boolean class', () => {
    for (const fn of ['avg', 'min', 'max']) {
      const text = withSummary({ type: fn, field: 'title' });
      expect(text.map((f) => [f.path, f.severity]), fn).toEqual([['views[0].list.kanban.summary', 'error']]);
      expect(text[0].message, fn).toContain(`summary "${fn}" over "title" (\`text\`)`);
      expect(text[0].hint, fn).toContain("summary: { type: 'count' }");
      expect(withSummary({ type: fn, field: 'is_locked' }), fn).toHaveLength(1);
      expect(withSummary({ type: fn, field: 'estimate' }), fn).toEqual([]);
    }
  });

  it('accepts a sum over a number, and judges nothing for count or none', () => {
    expect(withSummary({ type: 'sum', field: 'estimate' })).toEqual([]);
    expect(withSummary({ type: 'count' })).toEqual([]);
    expect(withSummary({ type: 'none' })).toEqual([]);
  });
});

// [#35143] A list view filter keyed on a field computed on read. The engine's
// filter seam (`assertFilterIsMaterializable`) refuses the query 400
// INVALID_FIELD, so the view opens on that error; the rule says so at publish.
describe('[#35143] a list view filter on a formula field', () => {
  const virtualFindings = (listView: AnyRec) =>
    validateListViewFieldRefs(stackWith(listView)).filter((f) => f.rule === LIST_VIEW_FILTER_FIELD_VIRTUAL);
  const on = (field: string) => [{ field, operator: 'equals', value: 1 }];

  it('a filter on a stored field is silent', () => {
    expect(virtualFindings(FULL_LIST_VIEW)).toEqual([]);
  });

  it.each([
    ['the rule-array shape', { filter: on('score') }, 'views[0].list.filter[0].field'],
    ['the condition-object shape', { filter: { score: { $gt: 1 } } }, 'views[0].list.filter.score'],
    ['a `userFilters.tabs[]` preset', { userFilters: { tabs: [{ name: 'hot', filter: on('score') }] } }, 'views[0].list.userFilters.tabs[0].filter[0].field'],
  ])('an error in %s, naming the fix in one line', (_label, patch, path) => {
    const findings = virtualFindings(mutate(patch as AnyRec));
    expect(findings.map((f) => [f.severity, f.path])).toEqual([['error', path]]);
    expect(findings[0].message).toContain('400 INVALID_FIELD');
    for (const line of [findings[0].message, findings[0].hint]) {
      expect(line).not.toContain('\n');
      expect(line.length, line).toBeLessThanOrEqual(200);
    }
  });

  it('a dotted key whose head is a formula stays the dotted verdict, and the filter-bar field list is not judged', () => {
    expect(virtualFindings(mutate({ filter: on('score.x') }))).toEqual([]);
    expect(virtualFindings(mutate({ userFilters: { fields: [{ field: 'score' }] } }))).toEqual([]);
  });

  for (const command of ['validate', 'build'] as const) {
    it(`fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: stackWith(mutate({ filter: on('score') })) }));
      expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_FILTER_FIELD_VIRTUAL);
    });
  }

  it('is refused at the runtime `view` door, and passes once the filter names a stored field', () => {
    const item = (filter: unknown) => ({ name: 'duly_task', object: 'duly_task', list: mutate({ filter }) });
    const refused = runRuntimeAuthoringRules({ type: 'view', item: item(on('score')), context: { objects: OBJECTS } });
    expect(refused.errors.map((f) => f.rule)).toEqual([LIST_VIEW_FILTER_FIELD_VIRTUAL]);
    const clean = runRuntimeAuthoringRules({ type: 'view', item: item(on('estimate')), context: { objects: OBJECTS } });
    expect(clean.errors).toEqual([]);
  });

  it('reaches an object write through its own `listViews` (the `object` door)', () => {
    const findings = validateReferenceIntegrity(
      { objects: [{ ...OBJECTS[0], listViews: { hot: { type: 'grid', columns: ['title'], filter: on('score') } } }, OBJECTS[1]] },
      { runtimeWriteType: 'object' },
    );
    expect(findings.map((f) => [f.rule, f.path])).toContainEqual([LIST_VIEW_FILTER_FIELD_VIRTUAL, 'objects[0].listViews.hot.filter[0].field']);
  });

  it('`os explain` carries the reasoning', () => {
    const text = explainRule(LIST_VIEW_FILTER_FIELD_VIRTUAL)!.paragraphs.join('\n');
    for (const fact of ['400 INVALID_FIELD', 'stored field', '`list-view-field-dotted`']) expect(text, fact).toContain(fact);
  });
});

// [#45477] A rule whose value names another field of the record. The name is
// judged like a filter key; the pair by what the query engine compares, and by
// whether the two numbers are in one currency or one unit.
describe('[#45477] a list view filter that compares two fields', () => {
  const amount = (name: string, currencyConfig?: AnyRec) => ({ name, type: 'currency', label: name, ...(currencyConfig ? { currencyConfig } : {}) });
  const quantity = (name: string, unitConfig: AnyRec) => ({ name, type: 'number', label: name, unitConfig });
  const ORDER = {
    name: 'duly_order',
    label: 'Order',
    fields: [
      { name: 'title', type: 'text', label: 'Title' },
      { name: 'code', type: 'text', label: 'Code' },
      { name: 'left_to_do', type: 'number', label: 'Left to do' },
      { name: 'on_order', type: 'number', label: 'On order' },
      { name: 'due_on', type: 'date', label: 'Due' },
      { name: 'seen_at', type: 'datetime', label: 'Seen' },
      { name: 'owed', type: 'formula', returnType: 'number', label: 'Owed' },
      { name: 'tags', type: 'multiselect', label: 'Tags' },
      { name: 'cur', type: 'text', label: 'Currency' },
      { name: 'cur_b', type: 'text', label: 'Other currency' },
      { name: 'uom', type: 'text', label: 'Unit' },
      amount('home_a'), amount('home_b', { currencyMode: 'dynamic' }),
      amount('usd_a', { currencyMode: 'fixed', defaultCurrency: 'USD' }), amount('usd_b', { currencyMode: 'fixed', defaultCurrency: 'USD' }),
      amount('eur', { currencyMode: 'fixed', defaultCurrency: 'EUR' }),
      amount('own_a', { currencyMode: 'record', currencyField: 'cur' }), amount('own_b', { currencyMode: 'record', currencyField: 'cur' }),
      amount('own_c', { currencyMode: 'record', currencyField: 'cur_b' }),
      quantity('kg_a', { unitMode: 'fixed', unit: 'KGM' }), quantity('kg_b', { unitMode: 'fixed', unit: 'KGM' }), quantity('gram', { unitMode: 'fixed', unit: 'GRM' }),
      quantity('any_a', { unitMode: 'record', unitField: 'uom' }), quantity('any_b', { unitMode: 'record', unitField: 'uom' }),
    ],
  };
  const rule = (field: string, other: string, operator = 'greater_than') => ({ field, operator, value: { $field: other } });
  const judge = (patch: AnyRec) => validateListViewFieldRefs({
    objects: [ORDER],
    views: [{ name: 'orders', list: { type: 'grid', data: { provider: 'object', object: 'duly_order' }, columns: ['title'], ...patch } }],
  }).map((f) => [f.severity, f.rule, f.path]);
  const AT = 'views[0].list.filter[0].value.$field';

  it.each([
    ['two numbers', 'left_to_do', 'on_order'], ['two texts', 'title', 'code'],
    ['two amounts in the organization\'s currency', 'home_a', 'home_b'], ['two amounts in one fixed currency', 'usd_a', 'usd_b'],
    ['two amounts that read one currency field', 'own_a', 'own_b'], ['a plain number and an amount', 'left_to_do', 'usd_a'],
    ['two quantities in one fixed unit', 'kg_a', 'kg_b'], ['two quantities that read one unit field', 'any_a', 'any_b'],
    ['a plain number and a quantity', 'kg_a', 'on_order'], ['a stored field and a system column', 'seen_at', 'created_at'],
  ])('%s pass', (_label, field, other) => {
    expect(judge({ filter: [rule(field, other)] })).toEqual([]);
  });

  it.each([
    ['a text and a number', 'title', 'on_order'], ['a date and a datetime', 'due_on', 'seen_at'],
    ['a stored field and a formula', 'left_to_do', 'owed'], ['a stored field and a list', 'title', 'tags'],
    ['two fixed currencies', 'usd_a', 'eur'], ['a fixed currency and the organization\'s', 'usd_a', 'home_a'],
    ['a record\'s own currency and a fixed one', 'own_a', 'usd_a'], ['amounts that read two currency fields', 'own_a', 'own_c'],
    ['two fixed units', 'kg_a', 'gram'], ['a record\'s own unit and a fixed one', 'any_a', 'kg_a'],
  ])('%s are refused, on one line each', (_label, field, other) => {
    expect(judge({ filter: [rule(field, other)] })).toEqual([['error', FILTER_FIELD_COMPARISON_REFUSED, AT]]);
    const mine = fired[fired.length - 1];
    for (const line of [mine.message, mine.hint]) {
      expect(line).not.toContain('\n');
      expect(line.length, line).toBeLessThanOrEqual(200);
    }
  });

  it.each([
    ['own_a', 'usd_a', 'currencyConfig.homeAmount'], ['own_a', 'own_c', 'currencyConfig.homeAmount'],
    ['any_a', 'kg_a', 'unitConfig.baseQuantity'],
  ])('%s against %s: names the key a `record`-mode field declares', (field, other, key) => {
    judge({ filter: [rule(field, other)] });
    expect(fired[fired.length - 1].hint).toContain(key);
  });

  // The field schema refuses both keys outside `record` mode.
  it.each([
    ['usd_a', 'eur', 'converted to the other\'s currency'], ['usd_a', 'home_a', 'cannot tell that the two are in one currency'],
    ['kg_a', 'gram', 'converted to the other\'s unit'],
  ])('%s against %s: names no key those fields cannot declare', (field, other, way) => {
    judge({ filter: [rule(field, other)] });
    const { hint } = fired[fired.length - 1];
    expect(hint).toContain(way);
    expect(hint).not.toMatch(/homeAmount|baseQuantity/);
  });

  it('a name the object lacks is the ordinary unknown field, at the name', () => {
    expect(judge({ filter: [rule('left_to_do', 'on_ordr')] })).toEqual([['error', LIST_VIEW_FIELD_UNKNOWN, AT]]);
  });

  it('a formula on the left is reported once, by the rule that already refuses it', () => {
    expect(judge({ filter: [rule('owed', 'on_order')] })).toEqual([['error', LIST_VIEW_FILTER_FIELD_VIRTUAL, 'views[0].list.filter[0].field']]);
  });

  it('reads a rule inside an any-of group and in a preset tab', () => {
    expect(judge({ filter: [{ or: [rule('left_to_do', 'on_order'), rule('title', 'on_order')] }] }))
      .toEqual([['error', FILTER_FIELD_COMPARISON_REFUSED, 'views[0].list.filter[0].or[1].value.$field']]);
    expect(judge({ userFilters: { tabs: [{ name: 'late', filter: [rule('title', 'on_order')] }] } }))
      .toEqual([['error', FILTER_FIELD_COMPARISON_REFUSED, 'views[0].list.userFilters.tabs[0].filter[0].value.$field']]);
  });

  it('is refused at the runtime `view` door, and passes once the two are comparable', () => {
    const run = (other: string) => runRuntimeAuthoringRules({
      type: 'view',
      item: { name: 'duly_order', object: 'duly_order', list: { type: 'grid', columns: ['title'], filter: [rule('left_to_do', other)] } },
      context: { objects: [ORDER] },
    }).errors.map((f) => f.rule);
    expect(run('title')).toEqual([FILTER_FIELD_COMPARISON_REFUSED]);
    expect(run('on_order')).toEqual([]);
  });

  it('`os explain` carries the reasoning', () => {
    const text = explainRule(FILTER_FIELD_COMPARISON_REFUSED)!.paragraphs.join('\n');
    for (const fact of ['400 INVALID_FILTER', 'homeAmount', 'baseQuantity', '100 JPY', 'default of 0']) expect(text, fact).toContain(fact);
  });
});
