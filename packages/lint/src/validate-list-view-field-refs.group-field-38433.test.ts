// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#38433] A list view `grouping.fields[].field` naming a field the engine
// does not group by. The grouping compiles to the group header query
// (`compileListViewGroupQuery`), whose `groupBy` `engine.aggregate` refuses
// with `400 INVALID_FIELD` over a multi-value or structured-JSON field
// (`assertGroupByNamesNoJsonStoredField`) and over a `formula` field
// (`assertGroupByTargetsAreStored`). The rule asks the same spec predicates,
// so each class is pinned here from the predicate the engine door reads.

import { describe, expect, it } from 'vitest';

import { STRUCTURED_JSON_TYPES, isMultiValueField, isVirtualSearchField } from '@objectstack/spec/data';
import { ListViewSchema } from '@objectstack/spec/ui';

import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  LIST_VIEW_FIELD_DOTTED,
  LIST_VIEW_FIELD_UNKNOWN,
  LIST_VIEW_GROUP_FIELD_UNGROUPABLE,
  validateListViewFieldRefs,
} from './validate-list-view-field-refs.js';

type AnyRec = Record<string, unknown>;

const OBJECTS = [
  {
    name: 'grp_task',
    label: 'Task',
    fields: [
      { name: 'title', type: 'text', label: 'Title' },
      { name: 'status', type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
      { name: 'labels', type: 'multiselect', label: 'Labels', options: [{ value: 'a', label: 'A' }] },
      { name: 'owners', type: 'lookup', reference: 'grp_account', multiple: true, label: 'Owners' },
      { name: 'account', type: 'lookup', reference: 'grp_account', label: 'Account' },
      { name: 'meta', type: 'json', label: 'Meta' },
      { name: 'score', type: 'formula', label: 'Score' },
    ],
  },
  {
    name: 'grp_account',
    label: 'Account',
    fields: [
      { name: 'name', type: 'text', label: 'Name' },
      { name: 'tags', type: 'tags', label: 'Tags' },
    ],
  },
];

const groupedBy = (field: string): AnyRec => ({
  name: 'all',
  type: 'grid',
  data: { provider: 'object', object: 'grp_task' },
  columns: ['title'],
  grouping: { fields: [{ field }] },
});

const stackWith = (listView: AnyRec): AnyRec => ({
  name: 'probe',
  objects: OBJECTS,
  views: [{ name: 'grp_task', object: 'grp_task', list: listView }],
});

const ungroupable = (field: string) =>
  validateListViewFieldRefs(stackWith(groupedBy(field))).filter((f) => f.rule === LIST_VIEW_GROUP_FIELD_UNGROUPABLE);

const declared = (name: string) =>
  OBJECTS.flatMap((o) => o.fields as AnyRec[]).find((f) => f.name === name) as { type: string; multiple?: boolean };

describe('[#38433] a list view grouped by a field the engine does not group by', () => {
  it.each([
    ['a multi-value field', 'labels', () => isMultiValueField(declared('labels') as never)],
    ['a multi-value reference (`multiple: true` lookup)', 'owners', () => isMultiValueField(declared('owners') as never)],
    ['a structured-JSON field', 'meta', () => STRUCTURED_JSON_TYPES.has(declared('meta').type)],
    ['a formula field', 'score', () => isVirtualSearchField(declared('score') as never)],
  ])('refuses %s, as the engine door\'s own predicate does', (_label, field, enginePredicate) => {
    expect(enginePredicate(), 'the engine door refuses this declaration').toBe(true);
    const findings = ungroupable(field);
    expect(findings.map((f) => [f.rule, f.severity, f.where, f.path])).toEqual([
      [LIST_VIEW_GROUP_FIELD_UNGROUPABLE, 'error', 'view "grp_task" › list › grouping', 'views[0].list.grouping.fields[0].field'],
    ]);
    expect(findings[0].message).toContain('400 INVALID_FIELD');
    // The fix holds: a grid column, or a grouping the engine accepts — never a
    // grid grouping on this field.
    expect(findings[0].hint).toContain(`Show "${field}" as a grid column`);
    expect(findings[0].hint).not.toContain('grid grouping');
    for (const line of [findings[0].message, findings[0].hint]) {
      expect(line).not.toContain('\n');
      expect(line.length, line).toBeLessThanOrEqual(200);
    }
  });

  it.each([
    ['a single-valued select', 'status'],
    ['a text field', 'title'],
    ['a single-valued lookup', 'account'],
  ])('CONTROL — %s, stored and single-valued, is quiet', (_label, field) => {
    expect(ungroupable(field)).toEqual([]);
    expect(validateListViewFieldRefs(stackWith(groupedBy(field)))).toEqual([]);
  });

  it('a dotted name is not this verdict: the engine refuses every dotted groupBy name on its own ground, multi-valued leaf or not', () => {
    // `account.tags` ends on a `tags` field, `account.name` on a text one; the
    // engine's dotted-name branch refuses both alike, so the storage class of
    // the leaf is not what the engine judges there. [#38654] That ground is
    // `list-view-field-dotted`, pinned in its own block below.
    expect(ungroupable('account.tags')).toEqual([]);
    expect(ungroupable('account.name')).toEqual([]);
  });

  // [M1 of the contract review] Only a grid sends its grouping to
  // `engine.aggregate` (objectui's `ListView.tsx` asks the group header query
  // under `currentView === 'grid'` alone). A gallery groups the cards it
  // fetched; a kanban board keeps drawing its cards when its swimlane count
  // read is refused; calendar, timeline, gantt and map do not read grouping.
  it('an absent `type` is a grid, the schema\'s default, and is judged', () => {
    const parsed = ListViewSchema.safeParse({ columns: ['title'] });
    expect(parsed.success && (parsed.data as { type?: unknown }).type).toBe('grid');
    const { type: _type, ...untyped } = groupedBy('labels');
    const findings = validateListViewFieldRefs(stackWith(untyped)).filter((f) => f.rule === LIST_VIEW_GROUP_FIELD_UNGROUPABLE);
    expect(findings.map((f) => [f.severity, f.path])).toEqual([['error', 'views[0].list.grouping.fields[0].field']]);
  });

  it.each(['kanban', 'gallery', 'calendar', 'timeline', 'gantt', 'map'])(
    'CONTROL — a `%s` list view is not judged: its grouping does not reach the engine',
    (type) => {
      for (const field of ['labels', 'owners', 'meta', 'score']) {
        const findings = validateListViewFieldRefs(stackWith({ ...groupedBy(field), type }))
          .filter((f) => f.rule === LIST_VIEW_GROUP_FIELD_UNGROUPABLE);
        expect(findings, `${type} grouped by ${field}`).toEqual([]);
      }
    },
  );

  it('a name that resolves to nothing stays `list-view-field-unknown`', () => {
    expect(ungroupable('nope')).toEqual([]);
  });

  it('judges every level of a multi-level grouping', () => {
    const listView = { ...groupedBy('status'), grouping: { fields: [{ field: 'status' }, { field: 'score' }] } };
    const findings = validateListViewFieldRefs(stackWith(listView)).filter((f) => f.rule === LIST_VIEW_GROUP_FIELD_UNGROUPABLE);
    expect(findings.map((f) => f.path)).toEqual(['views[0].list.grouping.fields[1].field']);
  });

  for (const command of ['validate', 'build'] as const) {
    it(`fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: stackWith(groupedBy('labels')) }));
      expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_GROUP_FIELD_UNGROUPABLE);
    });
  }

  it('is refused at the runtime `view` save door, and admitted once the grouping names a stored single-valued field', () => {
    const item = (field: string) => ({ name: 'grp_task', object: 'grp_task', list: groupedBy(field) });
    const refused = runRuntimeAuthoringRules({ type: 'view', item: item('meta'), context: { objects: OBJECTS } });
    expect(refused.errors.map((f) => [f.rule, f.severity])).toEqual([[LIST_VIEW_GROUP_FIELD_UNGROUPABLE, 'error']]);
    expect(refused.errors[0].path).toMatch(/grouping\.fields\[0\]\.field$/);
    const clean = runRuntimeAuthoringRules({ type: 'view', item: item('status'), context: { objects: OBJECTS } });
    expect(clean.errors).toEqual([]);
  });

  it('`os explain` carries the reasoning and the fix', () => {
    const text = explainRule(LIST_VIEW_GROUP_FIELD_UNGROUPABLE)!.paragraphs.join('\n');
    for (const fact of ['400 INVALID_FIELD', 'grid column', 'stored single-valued field', '`list-view-field-unknown`']) {
      expect(text, fact).toContain(fact);
    }
  });
});

// [#38654] A grid grouping level whose `field` is a dotted path. The group
// header query's `groupBy` is one of the object's own columns by its bare
// name: `engine.aggregate` refuses a dotted name the object does not declare
// verbatim, whatever its head or leaf (`assertGroupByTargetsAreStored`, 400
// INVALID_FIELD). The engine door itself judges the same names in
// `packages/objectql/src/aggregate-query-shape-door.group-by-dotted-lint-parity.test.ts`.
describe('[#38654] a grid list view grouped by a dotted path', () => {
  const dotted = (listView: AnyRec) =>
    validateListViewFieldRefs(stackWith(listView)).filter((f) => f.rule === LIST_VIEW_FIELD_DOTTED);

  it.each([
    ['a text leaf through a single-valued lookup', 'account.name', 'Group by "account" itself'],
    ['a multi-valued leaf through a single-valued lookup', 'account.tags', 'Group by "account" itself'],
    ['a path through a multi-valued lookup', 'owners.name', 'Group by a stored single-valued field of "grp_task"'],
    ['a path into a JSON-stored value', 'meta.x', 'Group by a stored single-valued field of "grp_task"'],
    ['a path under a scalar field', 'title.x', 'Group by a stored single-valued field of "grp_task"'],
  ])('refuses %s', (_label, field, remedy) => {
    const findings = validateListViewFieldRefs(stackWith(groupedBy(field)));
    expect(findings.map((f) => [f.rule, f.severity, f.where, f.path])).toEqual([
      [LIST_VIEW_FIELD_DOTTED, 'error', 'view "grp_task" › list › grouping', 'views[0].list.grouping.fields[0].field'],
    ]);
    expect(findings[0].message).toContain(`"${field}" is a dotted path`);
    expect(findings[0].message).toContain('400 INVALID_FIELD');
    expect(findings[0].hint).toContain(remedy);
    for (const line of [findings[0].message, findings[0].hint]) {
      expect(line).not.toContain('\n');
      expect(line.length, line).toBeLessThanOrEqual(200);
    }
  });

  it('CONTROL — the relation itself, a stored single-valued field, is quiet', () => {
    expect(validateListViewFieldRefs(stackWith(groupedBy('account')))).toEqual([]);
  });

  it('a head that resolves to nothing stays `list-view-field-unknown`, reported once', () => {
    const findings = validateListViewFieldRefs(stackWith(groupedBy('acount.name')));
    expect(findings.map((f) => f.rule)).toEqual([LIST_VIEW_FIELD_UNKNOWN]);
  });

  it('[#38794] an empty head (`.name`) is refused too: it names no field, and the engine refuses it', () => {
    const findings = validateListViewFieldRefs(stackWith(groupedBy('.name')));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [LIST_VIEW_FIELD_DOTTED, 'error', 'views[0].list.grouping.fields[0].field'],
    ]);
    expect(findings[0].message).toContain('400 INVALID_FIELD');
    expect(findings[0].hint).toContain('Group by a stored single-valued field of "grp_task"');
  });

  it('an absent `type` is a grid and is judged', () => {
    const { type: _type, ...untyped } = groupedBy('account.name');
    expect(dotted(untyped).map((f) => f.path)).toEqual(['views[0].list.grouping.fields[0].field']);
  });

  it.each(['calendar', 'timeline', 'gantt', 'map'])(
    'CONTROL — a `%s` list view is not judged: it does not read grouping',
    (type) => {
      expect(dotted({ ...groupedBy('account.name'), type })).toEqual([]);
    },
  );

  it('judges every level of a multi-level grouping', () => {
    const listView = { ...groupedBy('status'), grouping: { fields: [{ field: 'status' }, { field: 'account.name' }] } };
    expect(dotted(listView).map((f) => f.path)).toEqual(['views[0].list.grouping.fields[1].field']);
  });

  for (const command of ['validate', 'build'] as const) {
    it(`fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: stackWith(groupedBy('account.name')) }));
      expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_FIELD_DOTTED);
    });
  }

  it('is refused at the runtime `view` save door, and admitted once the grouping names the relation itself', () => {
    const item = (field: string) => ({ name: 'grp_task', object: 'grp_task', list: groupedBy(field) });
    const refused = runRuntimeAuthoringRules({ type: 'view', item: item('account.name'), context: { objects: OBJECTS } });
    expect(refused.errors.map((f) => [f.rule, f.severity])).toEqual([[LIST_VIEW_FIELD_DOTTED, 'error']]);
    expect(refused.errors[0].path).toMatch(/grouping\.fields\[0\]\.field$/);
    const clean = runRuntimeAuthoringRules({ type: 'view', item: item('account'), context: { objects: OBJECTS } });
    expect(clean.errors).toEqual([]);
  });

  it('is refused at the runtime `object` save door through the object\'s own list views', () => {
    const task = OBJECTS[0];
    const write = (field: string) =>
      runRuntimeAuthoringRules({
        type: 'object',
        item: { ...task, listViews: { by_account: groupedBy(field) } },
        context: { objects: OBJECTS },
      });
    const refused = write('account.name');
    expect(refused.errors.filter((f) => f.rule === LIST_VIEW_FIELD_DOTTED).map((f) => f.path)).toEqual([
      expect.stringMatching(/listViews\.by_account\.grouping\.fields\[0\]\.field$/),
    ]);
    const clean = write('account');
    expect(clean.errors.filter((f) => f.rule === LIST_VIEW_FIELD_DOTTED || f.rule === LIST_VIEW_FIELD_UNKNOWN)).toEqual([]);
  });

  it('`os explain` carries the grouping level, the engine door and the fix', () => {
    const text = explainRule(LIST_VIEW_FIELD_DOTTED)!.paragraphs.join('\n');
    for (const fact of ['grouping level\'s `field`', '`assertGroupByTargetsAreStored`', 'group by that relation itself']) {
      expect(text, fact).toContain(fact);
    }
  });
});

// [#38794] A kanban board takes `grouping.fields[0].field` as its swimlane and a
// gallery buckets its cards by every level; both read the name as a FLAT key
// of the fetched row, so a dotted name drops every card into one empty group
// (measured on the showcase: one "Uncategorized" swimlane, one "(empty)"
// gallery group, no warning). Refused with the grid's rule and condition.
describe('[#38794] a kanban or gallery list view grouped by a dotted path', () => {
  const kanban = (fields: AnyRec[]): AnyRec => ({
    ...groupedBy('status'),
    type: 'kanban',
    kanban: { groupByField: 'status' },
    grouping: { fields },
  });
  const gallery = (fields: AnyRec[]): AnyRec => ({ ...groupedBy('status'), type: 'gallery', grouping: { fields } });
  const dotted = (listView: AnyRec) =>
    validateListViewFieldRefs(stackWith(listView)).filter((f) => f.rule === LIST_VIEW_FIELD_DOTTED);

  it.each([
    ['kanban', kanban, 'one "Uncategorized" swimlane'],
    ['gallery', gallery, 'one "(empty)" group'],
  ] as const)('a `%s` grouped by `account.name` is refused, naming its own effect and the relation', (_k, view, effect) => {
    const findings = validateListViewFieldRefs(stackWith(view([{ field: 'account.name' }])));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [LIST_VIEW_FIELD_DOTTED, 'error', 'views[0].list.grouping.fields[0].field'],
    ]);
    expect(findings[0].message).toContain(effect);
    expect(findings[0].message).not.toContain('400 INVALID_FIELD');
    expect(findings[0].hint).toContain('Group by "account" itself');
    for (const line of [findings[0].message, findings[0].hint]) {
      expect(line).not.toContain('\n');
      expect(line.length, line).toBeLessThanOrEqual(200);
    }
  });

  it.each([
    ['kanban', kanban],
    ['gallery', gallery],
  ] as const)('CONTROL — a `%s` grouped by the relation itself is quiet', (_k, view) => {
    expect(validateListViewFieldRefs(stackWith(view([{ field: 'account' }])))).toEqual([]);
  });

  it.each([
    ['kanban', kanban],
    ['gallery', gallery],
  ] as const)('a `%s` grouped by an empty head (`.name`) is refused', (_k, view) => {
    expect(dotted(view([{ field: '.name' }])).map((f) => f.path)).toEqual(['views[0].list.grouping.fields[0].field']);
  });

  it('a gallery judges every level; a board only its swimlane, level 0, which is all it reads', () => {
    const levels = [{ field: 'status' }, { field: 'account.name' }];
    expect(dotted(gallery(levels)).map((f) => f.path)).toEqual(['views[0].list.grouping.fields[1].field']);
    expect(dotted(kanban(levels))).toEqual([]);
  });

  it('a head that resolves to nothing stays `list-view-field-unknown`, reported once', () => {
    const findings = validateListViewFieldRefs(stackWith(gallery([{ field: 'acount.name' }])));
    expect(findings.map((f) => f.rule)).toEqual([LIST_VIEW_FIELD_UNKNOWN]);
  });

  it('fails `validate`, and is refused at the runtime `view` save door', () => {
    const { errors } = splitBySeverity(runAuthoringRules('validate', { normalized: stackWith(kanban([{ field: 'account.name' }])) }));
    expect(errors.map((f) => f.rule)).toContain(LIST_VIEW_FIELD_DOTTED);
    const item = { name: 'grp_task', object: 'grp_task', list: gallery([{ field: 'account.name' }]) };
    const refused = runRuntimeAuthoringRules({ type: 'view', item, context: { objects: OBJECTS } });
    expect(refused.errors.map((f) => f.rule)).toEqual([LIST_VIEW_FIELD_DOTTED]);
  });

  it('`os explain` names the gallery and the board', () => {
    const text = explainRule(LIST_VIEW_FIELD_DOTTED)!.paragraphs.join('\n');
    for (const fact of ['gallery', 'kanban board', 'flat key', '`.name`']) expect(text, fact).toContain(fact);
  });
});
