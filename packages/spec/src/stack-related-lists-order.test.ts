// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27069] An object declares the business order of its related lists
 * (`relatedLists`), and a field group can place one body table
 * (`fieldGroups[].relatedList`). Both name INBOUND relationships, and both are
 * strict names: the shape is judged at parse, and whether the relationship
 * exists is judged at `defineStack`, where every child's fields are known.
 *
 * Refusals assert the ADR-0112 envelope (`code` + `status`), the issue count
 * and the named subjects — the entry and the inbound relationships that exist —
 * never a bare `toThrow()`, which a refusal for any other reason would satisfy.
 * Every refusal row's CONTROL differs from it by one entry alone.
 */
import { describe, it, expect } from 'vitest';
import { defineStack } from './stack.zod';
import { ObjectSchema } from './data/object.zod';

type Refusal = Error & { code?: string; status?: number; issues?: readonly string[] };

const manifest = {
  id: 'com.example.rlo',
  namespace: 'rlo',
  name: 'rlo',
  version: '1.0.0',
  type: 'module' as const,
};

const lead = (extra: Record<string, unknown> = {}) => ({
  name: 'rlo_lead',
  label: 'Lead',
  fields: { name: { type: 'text' as const, label: 'Name' } },
  ...extra,
});
const task = {
  name: 'rlo_task',
  label: 'Task',
  fields: { lead_id: { type: 'lookup' as const, label: 'Lead', reference: 'rlo_lead' } },
};
const event = {
  name: 'rlo_event',
  label: 'Event',
  fields: {
    who_id: { type: 'lookup' as const, label: 'Who', reference: 'rlo_lead' },
    related_to: { type: 'lookup' as const, label: 'Related To', reference: 'rlo_lead' },
  },
};
const note = { name: 'rlo_note', label: 'Note', fields: { title: { type: 'text' as const, label: 'Title' } } };
// [#27478] A body table: an inline-edited master_detail child with no relatedList
// (#35597: a master_detail with no relatedList is one with or without inlineEdit).
const line = {
  name: 'rlo_line',
  label: 'Line',
  fields: { lead_id: { type: 'master_detail' as const, label: 'Lead', reference: 'rlo_lead', inlineEdit: 'grid' as const } },
};

const stackOf = (parent: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ manifest, objects: [parent, task, event, note, line], ...extra }) as any;

const refusalOf = (fn: () => unknown): Refusal | undefined => {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e as Refusal;
  }
};

describe('ObjectSchema.relatedLists — the shape', () => {
  it('accepts child object names and object.field entries', () => {
    expect(ObjectSchema.safeParse(lead({ relatedLists: ['task', 'event.related_to'] })).success).toBe(true);
  });

  it.each([
    ['a non-array', 'task'],
    ['a non-string entry', [1]],
    ['a non-snake entry', ['Task']],
    ['a two-dot entry', ['a.b.c']],
  ])('refuses %s', (_label, relatedLists) => {
    expect(ObjectSchema.safeParse(lead({ relatedLists })).success).toBe(false);
  });
});

describe('ObjectFieldGroupSchema.relatedList — a group that stands for a body table', () => {
  const groups = [
    { key: 'basics', label: 'Basics' },
    { key: 'lines', label: 'Lines', relatedList: 'rlo_task.lead_id' },
  ];

  it('accepts a group that names a relationship and holds no fields', () => {
    const parsed = ObjectSchema.safeParse(lead({
      fieldGroups: groups,
      fields: { name: { type: 'text', label: 'Name', group: 'basics' } },
    }));
    expect(parsed.success).toBe(true);
  });

  it('refuses a field that names such a group as its group, at the field', () => {
    const parsed = ObjectSchema.safeParse(lead({
      fieldGroups: groups,
      fields: { name: { type: 'text', label: 'Name', group: 'lines' } },
    }));
    expect(parsed.success).toBe(false);
    const issue = parsed.error!.issues.find((i) => i.path.join('.') === 'fields.name.group');
    expect(issue?.message).toContain("places the related list 'rlo_task.lead_id'");
  });
});

describe('defineStack — relatedLists names an inbound relationship', () => {
  it('accepts entries naming a child, and one FK of a child with several (control)', () => {
    expect(() => defineStack(stackOf(lead({ relatedLists: ['rlo_task', 'rlo_event.related_to', 'rlo_event'] })))).not.toThrow();
  });

  it('refuses an entry that matches no inbound relationship, naming the entry and the relationships that exist', () => {
    const refusal = refusalOf(() => defineStack(stackOf(lead({ relatedLists: ['rlo_task', 'nope'] }))));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(typeof refusal?.status).toBe('number');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("Object 'rlo_lead' relatedLists[1] 'nope' matches no inbound relationship");
    expect(refusal?.issues?.[0]).toContain("'rlo_task', 'rlo_event.who_id', 'rlo_event.related_to'");
  });

  it('refuses a declared child that has no FK to this object, and a field that is not one', () => {
    const refusal = refusalOf(() => defineStack(stackOf(lead({ relatedLists: ['rlo_note', 'rlo_event.nope'] }))));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toHaveLength(2);
    expect(refusal?.issues?.[0]).toContain("relatedLists[0] 'rlo_note'");
    expect(refusal?.issues?.[1]).toContain("relatedLists[1] 'rlo_event.nope'");
  });

  it('says so when the object has no inbound relationship at all', () => {
    const refusal = refusalOf(() => defineStack(({ manifest, objects: [lead({ relatedLists: ['rlo_task'] })] }) as any));
    expect(refusal?.issues?.[0]).toContain('it has none');
  });

  it('sees an FK an objectExtensions entry adds', () => {
    const extended = {
      objectExtensions: [{ extend: 'rlo_note', fields: { lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead' } } }],
    };
    expect(() => defineStack(stackOf(lead({ relatedLists: ['rlo_note'] }), extended))).not.toThrow();
  });

  it('leaves a child declared only by a sibling package unjudged', () => {
    expect(() => defineStack(stackOf(lead({ relatedLists: ['rlo_sibling'] })), { artifactObjects: ['rlo_sibling'] })).not.toThrow();
    expect(refusalOf(() => defineStack(stackOf(lead({ relatedLists: ['rlo_sibling'] }))))?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
  });

  it('judges an artifact whose objects live only in package bodies, once per object name', () => {
    const body = (parent: Record<string, unknown>) => ({
      manifest: { ...manifest, id: 'com.example.rlo-body', objects: [parent, task, event, note] },
    });
    const stack = (parent: Record<string, unknown>) => ({ manifest, packages: [body(parent)] }) as any;
    expect(() => defineStack(stack(lead({ relatedLists: ['rlo_task'] })))).not.toThrow();
    const refusal = refusalOf(() => defineStack(stack(lead({ relatedLists: ['rlo_note'] }))));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toEqual([expect.stringContaining("Object 'rlo_lead' relatedLists[0] 'rlo_note'")]);
    // The same object declared top-level AND in a body is one verdict, not two.
    const twice = refusalOf(() => defineStack(({ ...stack(lead({ relatedLists: ['rlo_note'] })), objects: [lead({ relatedLists: ['rlo_note'] })] }) as any));
    expect(twice?.issues?.filter((i) => i.includes("relatedLists[0] 'rlo_note'"))).toHaveLength(1);
  });

  it('judges a field group relatedList the same way', () => {
    const groups = (relatedList: string) => [{ key: 'lines', label: 'Lines', relatedList }];
    expect(() => defineStack(stackOf(lead({ fieldGroups: groups('rlo_line') })))).not.toThrow();
    const refusal = refusalOf(() => defineStack(stackOf(lead({ fieldGroups: groups('rlo_nope') }))));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues?.[0]).toContain("Object 'rlo_lead' fieldGroups[0].relatedList 'rlo_nope'");
  });
});

/**
 * [#27478, ruling B on #27055] A field group's `relatedList` only POSITIONS a
 * body table; body-ness is the FK's own keys (`isBodyTableRelationship`). A
 * group naming a side card or a hidden list would draw nothing at the group,
 * so `defineStack` refuses it with a prescription. Each refusal's control
 * differs from it by the FK's keys or by the entry alone.
 */
describe('defineStack — a field group relatedList names body tables only', () => {
  const groups = (relatedList: string) => [{ key: 'basics', label: 'Basics' }, { key: 'lines', label: 'Lines', relatedList }];
  const withChild = (child: Record<string, unknown>, relatedList: string) =>
    ({ manifest, objects: [lead({ fieldGroups: groups(relatedList) }), child] }) as any;
  const taskFk = (keys: Record<string, unknown>) => ({
    ...task,
    fields: { lead_id: { ...task.fields.lead_id, ...keys } },
  });
  const lineFk = (keys: Record<string, unknown>) => ({
    ...line,
    fields: { lead_id: { ...line.fields.lead_id, ...keys } },
  });

  it('accepts a group naming what it may place: relatedList primary, or a master_detail with no relatedList (controls)', () => {
    expect(() => defineStack(withChild(taskFk({ relatedList: 'primary' }), 'rlo_task'))).not.toThrow();
    expect(() => defineStack(withChild(line, 'rlo_line'))).not.toThrow();
    expect(() => defineStack(withChild(lineFk({ inlineEdit: 'grid' }), 'rlo_line.lead_id'))).not.toThrow();
    // #35597 / #35889: a group may name a plain master_detail (no inlineEdit); the group makes it a body table.
    expect(() => defineStack(withChild(lineFk({ inlineEdit: undefined }), 'rlo_line'))).not.toThrow();
  });

  it('refuses a group naming a side card, with the FK and the prescription', () => {
    const refusal = refusalOf(() => defineStack(withChild(task, 'rlo_task')));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(typeof refusal?.status).toBe('number');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain(
      "Object 'rlo_lead' fieldGroups[1].relatedList 'rlo_task' names a related list that is not a body table: 'rlo_task.lead_id' is a side card.",
    );
    expect(refusal?.issues?.[0]).toContain("Set relatedList: 'primary' on that FK, or remove the group's relatedList.");
  });

  it("refuses an inline-edited master_detail that keeps itself a side card with relatedList: true", () => {
    const refusal = refusalOf(() => defineStack(withChild(lineFk({ relatedList: true }), 'rlo_line')));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toEqual([expect.stringContaining("'rlo_line.lead_id' is a side card")]);
  });

  it('refuses a hidden list and a master_detail hidden by relatedList: false, naming which', () => {
    expect(refusalOf(() => defineStack(withChild(lineFk({ inlineEdit: undefined, relatedList: false }), 'rlo_line')))?.issues)
      .toEqual([expect.stringContaining("'rlo_line.lead_id' is hidden (relatedList: false)")]);
    expect(refusalOf(() => defineStack(withChild(taskFk({ relatedList: false }), 'rlo_task')))?.issues)
      .toEqual([expect.stringContaining("'rlo_task.lead_id' is hidden (relatedList: false)")]);
  });

  it('refuses a bare child name when any FK it names is not a body table, pointing at object.field', () => {
    const mixed = {
      ...event,
      fields: { ...event.fields, related_to: { ...event.fields.related_to, relatedList: 'primary' } },
    };
    const refusal = refusalOf(() => defineStack(withChild(mixed, 'rlo_event')));
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("'rlo_event.who_id' is a side card");
    expect(refusal?.issues?.[0]).toContain("name only the body table as object.field ('rlo_event.related_to')");
    // Control: the one FK that is a body table, named as object.field.
    expect(() => defineStack(withChild(mixed, 'rlo_event.related_to'))).not.toThrow();
  });

  it('does not judge relatedLists entries this way: they order side cards too (control)', () => {
    expect(() => defineStack(stackOf(lead({ relatedLists: ['rlo_task', 'rlo_line'] })))).not.toThrow();
  });

  it('leaves a group naming a child it cannot see unjudged, as the name check does', () => {
    expect(() => defineStack(stackOf(lead({ fieldGroups: groups('rlo_sibling') })), { artifactObjects: ['rlo_sibling'] })).not.toThrow();
  });

  it('a name matching nothing is the unknown-name refusal alone, not also this one', () => {
    const refusal = refusalOf(() => defineStack(stackOf(lead({ fieldGroups: groups('rlo_note') }))));
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain('matches no inbound relationship');
  });
});

/**
 * [#35897 · #35899] A declared `relatedLists` is the record page's tab list,
 * and an entry may be the object form `{ list, label?, columns? }`. The three
 * built-in tab names (`sys_attachment`, `sys_approval_request`,
 * `sys_activity`) name the page's own tabs: bare only, and never judged as a
 * child. Each refusal row's control differs from it by one key or one entry.
 */
describe('ObjectSchema.relatedLists — entries with a title and columns, and the built-in tabs', () => {
  it('accepts bare names, object entries and the built-in tab names, mixed (control)', () => {
    const parsed = ObjectSchema.safeParse(lead({
      relatedLists: [
        { list: 'rlo_line', label: 'Line items', columns: ['product', 'amount'] },
        'rlo_task',
        { list: 'rlo_event.related_to' },
        'sys_attachment',
        'sys_approval_request',
        'sys_activity',
      ],
    }));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.relatedLists?.[0]).toEqual({ list: 'rlo_line', label: 'Line items', columns: ['product', 'amount'] });
  });

  it.each(['sys_attachment', 'sys_approval_request', 'sys_activity'])(
    "refuses the object form of the built-in tab '%s', prescribing the bare name",
    (builtin) => {
      const parsed = ObjectSchema.safeParse(lead({ relatedLists: [{ list: builtin, columns: ['name'] }] }));
      expect(parsed.success).toBe(false);
      const messages = JSON.stringify(parsed.error!.issues);
      expect(messages).toContain('built-in record-page tabs');
      expect(ObjectSchema.safeParse(lead({ relatedLists: [builtin] })).success).toBe(true);
    },
  );

  it.each([
    ['an unknown key', { list: 'rlo_task', filter: { done: false } }],
    ['the wrong word for the title', { list: 'rlo_task', title: 'Tasks' }],
    ['column objects', { list: 'rlo_task', columns: [{ field: 'name' }] }],
    ['an empty column list', { list: 'rlo_task', columns: [] }],
    ['an empty label', { list: 'rlo_task', label: '' }],
    ['no list', { label: 'Tasks' }],
    ['a non-snake list', { list: 'Task' }],
  ])('refuses %s in an object entry', (_label, entry) => {
    expect(ObjectSchema.safeParse(lead({ relatedLists: [entry] })).success).toBe(false);
  });

  it('suggests label for title', () => {
    const parsed = ObjectSchema.safeParse(lead({ relatedLists: [{ list: 'rlo_task', title: 'Tasks' }] }));
    expect(JSON.stringify(parsed.error!.issues)).toContain('`title` → `label`');
  });
});

describe('defineStack — relatedLists object entries and built-in tab names', () => {
  it('leaves the built-in tab names unjudged, and judges an object entry by its list (control)', () => {
    expect(() => defineStack(stackOf(lead({
      relatedLists: ['sys_attachment', { list: 'rlo_task', label: 'Tasks' }, 'sys_approval_request', 'sys_activity'],
    })))).not.toThrow();
  });

  it("refuses an object entry whose list matches no inbound relationship, at the entry's index", () => {
    const refusal = refusalOf(() => defineStack(stackOf(lead({ relatedLists: ['sys_activity', { list: 'rlo_note', columns: ['title'] }] }))));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(typeof refusal?.status).toBe('number');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("Object 'rlo_lead' relatedLists[1] 'rlo_note' matches no inbound relationship");
  });
});

/**
 * [#40888] A child's record pointer (a `text` field declaring `referenceVia`)
 * names a record of any object, so it is an inbound relationship of every
 * object: an entry may name its child (bare, or `child.field`). Each refusal
 * row's control differs from it by the pointer alone.
 */
describe('defineStack — relatedLists names a child that points here through a record pointer', () => {
  const memo = (pointer: Record<string, unknown> = { referenceVia: 'object_name' }) => ({
    name: 'rlo_memo',
    label: 'Memo',
    fields: {
      heading: { type: 'text' as const, label: 'Heading' },
      object_name: { type: 'text' as const, label: 'Related Object' },
      record_id: { type: 'text' as const, label: 'Related To', ...pointer },
    },
  });
  const pointerStack = (parent: Record<string, unknown>, child: Record<string, unknown> = memo()) =>
    ({ manifest, objects: [parent, task, child] }) as any;

  it('accepts the bare child and child.field, on any object (controls)', () => {
    expect(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_task', 'rlo_memo'] })))).not.toThrow();
    expect(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_memo.record_id'] })))).not.toThrow();
    expect(() => defineStack(pointerStack(lead({ relatedLists: [{ list: 'rlo_memo', columns: ['heading'] }] })))).not.toThrow();
    // The same child, named by an object it has no lookup to: the pointer can name it too.
    expect(() => defineStack(pointerStack({ name: 'rlo_deal', label: 'Deal', fields: {}, relatedLists: ['rlo_memo'] }))).not.toThrow();
  });

  it('refuses the same child once its text field declares no referenceVia, listing the pointer where there is one', () => {
    const refusal = refusalOf(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_memo'] }), memo({}))));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("Object 'rlo_lead' relatedLists[0] 'rlo_memo' matches no inbound relationship");

    const named = refusalOf(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_memo.heading'] }))));
    expect(named?.issues).toHaveLength(1);
    expect(named?.issues?.[0]).toContain("'rlo_memo.heading' matches no inbound relationship");
    expect(named?.issues?.[0]).toContain("'rlo_task', 'rlo_memo'");
  });

  it('refuses a field group naming a pointer list with the pointer sentence: it is never a body table', () => {
    const refusal = refusalOf(() => defineStack(pointerStack(lead({
      fieldGroups: [{ key: 'memos', label: 'Memos', relatedList: 'rlo_memo' }],
    }))));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toBe(
      "Object 'rlo_lead' fieldGroups[0].relatedList 'rlo_memo' names a record pointer list ('rlo_memo.record_id'), " +
        "which is never a body table: a field group's relatedList only places a body table, so the record page draws " +
        "nothing at the group. Remove the group's relatedList, and name the list in relatedLists to show it as a tab.",
    );
    expect(refusal?.issues?.[0]).not.toContain("relatedList: 'primary'");
  });

  // A child holding a master_detail to this object AND a pointer: its bare
  // name keeps meaning the FK, as before pointers counted.
  const call = (extra: Record<string, unknown> = {}) => ({
    name: 'rlo_call',
    label: 'Call',
    fields: {
      lead_id: { type: 'master_detail' as const, label: 'Lead', reference: 'rlo_lead', ...extra },
      object_name: { type: 'text' as const, label: 'Related Object' },
      record_id: { type: 'text' as const, label: 'Related To', referenceVia: 'object_name' },
    },
  });

  it('accepts a field group placing the master_detail of a child that also holds a pointer, as main does', () => {
    expect(() => defineStack(pointerStack(lead({
      fieldGroups: [{ key: 'calls', label: 'Calls', relatedList: 'rlo_call' }],
    }), call()))).not.toThrow();
    expect(() => defineStack(pointerStack(lead({
      fieldGroups: [{ key: 'calls', label: 'Calls', relatedList: 'rlo_call.lead_id' }],
    }), call()))).not.toThrow();
  });

  it('refuses that group naming the pointer by child.field, and names the FK side card as before (controls)', () => {
    const pointer = refusalOf(() => defineStack(pointerStack(lead({
      fieldGroups: [{ key: 'calls', label: 'Calls', relatedList: 'rlo_call.record_id' }],
    }), call())));
    expect(pointer?.issues).toHaveLength(1);
    expect(pointer?.issues?.[0]).toContain("names a record pointer list ('rlo_call.record_id')");
    // The FK made a side card: the body-table sentence names the FK alone, not the pointer.
    const side = refusalOf(() => defineStack(pointerStack(lead({
      fieldGroups: [{ key: 'calls', label: 'Calls', relatedList: 'rlo_call' }],
    }), call({ relatedList: true }))));
    expect(side?.issues).toHaveLength(1);
    expect(side?.issues?.[0]).toContain("'rlo_call.lead_id' is a side card");
    expect(side?.issues?.[0]).not.toContain('record_id');
  });

  it('accepts the bare name and child.field for the pointer of a child with an FK here', () => {
    expect(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_call', 'rlo_call.record_id'] }), call()))).not.toThrow();
  });

  it('counts no pointer whose referenceVia names no other field of the child', () => {
    const orphan = { ...memo({ referenceVia: 'missing' }) };
    const refusal = refusalOf(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_memo'] }), orphan)));
    expect(refusal?.issues?.[0]).toContain("'rlo_memo' matches no inbound relationship");
    const self = refusalOf(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_memo'] }), memo({ referenceVia: 'record_id' }))));
    expect(self?.issues?.[0]).toContain("'rlo_memo' matches no inbound relationship");
    // An inherited key is no declared field either.
    const proto = refusalOf(() => defineStack(pointerStack(lead({ relatedLists: ['rlo_memo'] }), memo({ referenceVia: '__proto__' }))));
    expect(proto?.issues?.[0]).toContain("'rlo_memo' matches no inbound relationship");
  });

  it('keeps the built-in names: a child named like the activity stream gives no pointer list', () => {
    const streamPart = { ...memo(), name: 'sys_comment' };
    // `sys_comment` is a platform name, left unjudged when the stack does not
    // declare it; declared here with a pointer, it still names no list.
    const refusal = refusalOf(() => defineStack(pointerStack(lead({ relatedLists: ['sys_comment'] }), streamPart)));
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("'sys_comment' matches no inbound relationship");
  });
});
