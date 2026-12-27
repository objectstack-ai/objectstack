// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27069] `validateRelatedListRefs` — the publish door's copy of the verdict
 * `defineStack` gives a related-list name that matches no inbound
 * relationship. The rule's own cases, and the pin that holds its sentence to
 * `defineStack`'s word for word.
 */
import { describe, expect, it } from 'vitest';
import { composeStacks, defineStack } from '@objectstack/spec';

import {
  RELATED_LIST_ATTACHMENTS_OFF,
  RELATED_LIST_COLUMN_UNKNOWN,
  RELATED_LIST_GROUP_NOT_BODY,
  RELATED_LIST_REF_UNKNOWN,
  RELATED_LIST_STREAM_PART,
  relatedListGroupNotBodyStableMessage,
  relatedListRefStableMessage,
  validateRelatedListRefs,
} from './validate-related-list-refs.js';

const lead = (extra: Record<string, unknown> = {}) => ({
  name: 'rlo_lead',
  label: 'Lead',
  fields: { name: { type: 'text', label: 'Name' } },
  ...extra,
});
const task = { name: 'rlo_task', label: 'Task', fields: { lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead' } } };
const event = {
  name: 'rlo_event',
  label: 'Event',
  fields: {
    who_id: { type: 'lookup', label: 'Who', reference: 'rlo_lead' },
    related_to: { type: 'lookup', label: 'Related To', reference: 'rlo_lead' },
    created_by: { type: 'lookup', label: 'Created By', reference: 'rlo_lead' },
  },
};
const note = { name: 'rlo_note', label: 'Note', fields: { title: { type: 'text', label: 'Title' } } };
const stackOf = (parent: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  objects: [parent, task, event, note],
  ...extra,
});
const rules = (stack: Record<string, unknown>, wholeCollection?: boolean) =>
  validateRelatedListRefs(stack, wholeCollection ? { wholeCollection } : undefined).map((f) => [f.rule, f.path]);

describe('validateRelatedListRefs', () => {
  it('accepts a child name, and object.field for one FK of a child with several (control)', () => {
    expect(rules(stackOf(lead({ relatedLists: ['rlo_task', 'rlo_event.related_to', 'rlo_event'] })))).toEqual([]);
  });

  it('refuses a declared child with no FK, and a field that is not an inbound FK', () => {
    expect(rules(stackOf(lead({ relatedLists: ['rlo_note', 'rlo_event.nope', 'rlo_task'] })))).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[0]'],
      [RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[1]'],
    ]);
  });

  it('an audit FK is not an inbound relationship an entry may name', () => {
    expect(rules(stackOf(lead({ relatedLists: ['rlo_event.created_by'] })))).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[0]'],
    ]);
  });

  it('a child the stack does not hold is judged on the whole collection only', () => {
    const stack = stackOf(lead({ relatedLists: ['rlo_elsewhere'] }));
    expect(rules(stack)).toEqual([]);
    expect(rules(stack, true)).toEqual([[RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[0]']]);
  });

  it('sees an FK an objectExtensions entry adds', () => {
    const extended = { objectExtensions: [{ extend: 'rlo_note', fields: { lead_id: { type: 'lookup', reference: 'rlo_lead' } } }] };
    expect(rules(stackOf(lead({ relatedLists: ['rlo_note'] }), extended))).toEqual([]);
    expect(rules(stackOf(lead({ relatedLists: ['rlo_note'] })))).toHaveLength(1);
  });

  it('judges a field group relatedList, and reads the map form of objects', () => {
    const groups = [{ key: 'basics', label: 'Basics' }, { key: 'lines', label: 'Lines', relatedList: 'rlo_nope' }];
    expect(rules(stackOf(lead({ fieldGroups: groups })), undefined)).toEqual([]);
    expect(rules(stackOf(lead({ fieldGroups: groups })), true)).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'objects[0].fieldGroups[1].relatedList'],
    ]);
    const mapForm = { objects: { rlo_lead: { fields: {}, relatedLists: ['rlo_note'] }, rlo_note: note } };
    expect(rules(mapForm)).toEqual([[RELATED_LIST_REF_UNKNOWN, 'objects.rlo_lead.relatedLists[0]']]);
  });

  it('skips junk without throwing', () => {
    expect(() => validateRelatedListRefs({ objects: [null, 7, 'x', lead({ relatedLists: [1, '', null] })] })).not.toThrow();
    expect(validateRelatedListRefs({})).toEqual([]);
  });

  it('a field group naming a suppressed list is related-list-group-not-body; any other lookup or master_detail is its control (#27478, #41413)', () => {
    const line = {
      name: 'rlo_line',
      label: 'Line',
      fields: { lead_id: { type: 'master_detail', label: 'Lead', reference: 'rlo_lead', inlineEdit: 'grid' } },
    };
    const groups = (relatedList: string) => [{ key: 'basics', label: 'Basics' }, { key: 'lines', label: 'Lines', relatedList }];
    const stack = (relatedList: string, child: Record<string, unknown> = task) =>
      ({ objects: [lead({ fieldGroups: groups(relatedList) }), child, line] });
    const hiddenTask = { ...task, fields: { lead_id: { ...task.fields.lead_id, relatedList: false } } };
    expect(rules(stack('rlo_task', hiddenTask))).toEqual([[RELATED_LIST_GROUP_NOT_BODY, 'objects[0].fieldGroups[1].relatedList']]);
    const finding = validateRelatedListRefs(stack('rlo_task', hiddenTask))[0]!;
    expect(finding.severity).toBe('error');
    expect(finding.where).toBe('object "rlo_lead" › fieldGroups');
    expect(finding.message).toContain("'rlo_task.lead_id' declares relatedList: false");
    // Controls: the same group naming a plain lookup (#41413), a master_detail, and a plain master_detail.
    expect(rules(stack('rlo_task'))).toEqual([]);
    expect(rules(stack('rlo_line'))).toEqual([]);
    const plainLine = { ...line, name: 'rlo_step', fields: { lead_id: { type: 'master_detail', label: 'Lead', reference: 'rlo_lead' } } };
    expect(rules(stack('rlo_step', plainLine))).toEqual([]);
    // relatedLists entries are not judged this way.
    expect(rules({ objects: [lead({ relatedLists: ['rlo_task', 'rlo_line'] }), hiddenTask, line] })).toEqual([]);
  });

  it('writes the sentence defineStack writes for the same entry, word for word', () => {
    const manifest = { id: 'com.example.rlo', namespace: 'rlo', name: 'rlo', version: '1.0.0', type: 'module' as const };
    const hiddenTask = { ...task, fields: { lead_id: { ...task.fields.lead_id, relatedList: false } } };
    const hiddenEvent = { ...event, fields: { ...event.fields, who_id: { ...event.fields.who_id, relatedList: false } } };
    const stack = stackOf(lead({
      relatedLists: ['rlo_task', 'rlo_task.nope'],
      fieldGroups: [
        { key: 'lines', label: 'Lines', relatedList: 'rlo_note' },
        { key: 'tasks', label: 'Tasks', relatedList: 'rlo_task' },
        { key: 'events', label: 'Events', relatedList: 'rlo_event' },
      ],
    }));
    stack.objects = [stack.objects[0], hiddenTask, hiddenEvent, note] as never;
    let issues: readonly string[] = [];
    try {
      defineStack({ manifest, ...stack } as never);
    } catch (e) {
      issues = (e as { issues?: readonly string[] }).issues ?? [];
    }
    const messages = validateRelatedListRefs(stack).map((f) => f.message);
    expect(messages).toHaveLength(4);
    expect(issues).toEqual(messages);
  });
});

/**
 * [#35897 · #35899] The built-in tab names and an object entry's own columns.
 * Each finding row's control differs from it by one key or one entry.
 */
describe('validateRelatedListRefs — built-in tabs and an entry\'s columns', () => {
  const findings = (stack: Record<string, unknown>, wholeCollection?: boolean) =>
    validateRelatedListRefs(stack, wholeCollection ? { wholeCollection } : undefined).map((f) => [f.severity, f.rule, f.path]);
  // The platform objects as the runtime door's whole collection holds them: none points at the parent.
  const platform = [
    { name: 'sys_attachment', label: 'Attachment', fields: { file_name: { type: 'text', label: 'File' } } },
    { name: 'sys_comment', label: 'Comment', fields: { body: { type: 'text', label: 'Body' } } },
    { name: 'sys_activity', label: 'Activity', fields: { subject: { type: 'text', label: 'Subject' } } },
  ];
  const withPlatform = (parent: Record<string, unknown>) => ({ objects: [parent, task, event, note, ...platform] });

  it('never judges the three built-in tab names as children, even on the whole collection (control)', () => {
    const parent = lead({ enable: { files: true }, relatedLists: ['sys_attachment', 'sys_approval_request', 'sys_activity', 'rlo_task'] });
    expect(findings(withPlatform(parent), true)).toEqual([]);
    expect(findings(stackOf(parent))).toEqual([]);
  });

  it("warns on 'sys_attachment' when the object does not enable files; enabling them is the control", () => {
    expect(findings(stackOf(lead({ relatedLists: ['rlo_task', 'sys_attachment'] })))).toEqual([
      ['warning', RELATED_LIST_ATTACHMENTS_OFF, 'objects[0].relatedLists[1]'],
    ]);
    expect(findings(stackOf(lead({ enable: { files: true }, relatedLists: ['rlo_task', 'sys_attachment'] })))).toEqual([]);
  });

  it("warns on a part of the activity stream and prescribes 'sys_activity', in place of the unknown-name error", () => {
    const stack = withPlatform(lead({ relatedLists: ['sys_comment', 'sys_audit_log'] }));
    expect(findings(stack, true)).toEqual([
      ['warning', RELATED_LIST_STREAM_PART, 'objects[0].relatedLists[0]'],
      ['warning', RELATED_LIST_STREAM_PART, 'objects[0].relatedLists[1]'],
    ]);
    const [first] = validateRelatedListRefs(stack, { wholeCollection: true });
    expect(first.hint).toContain("'sys_activity'");
  });

  it('judges an object entry by its list, as a bare entry is', () => {
    expect(findings(stackOf(lead({ relatedLists: [{ list: 'rlo_note', label: 'Notes' }] })))).toEqual([
      ['error', RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[0]'],
    ]);
    expect(findings(stackOf(lead({ relatedLists: [{ list: 'rlo_task', label: 'Tasks' }] })))).toEqual([]);
  });

  it("refuses an entry column that is no field of the child, naming the column; a child field and an injected column are the control", () => {
    expect(findings(stackOf(lead({ relatedLists: [{ list: 'rlo_task', columns: ['lead_id', 'nope', 'created_at'] }] })))).toEqual([
      ['error', RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].relatedLists[0].columns[1]'],
    ]);
    const [finding] = validateRelatedListRefs(stackOf(lead({ relatedLists: [{ list: 'rlo_task', columns: ['nope'] }] })));
    expect(finding.message).toContain("'nope' is not a field of 'rlo_task'");
  });

  it("walks a dotted column as a relationship path from the child (#35923 review S1)", () => {
    // `lead_id.name` resolves through the task's lookup to the lead.
    expect(findings(stackOf(lead({ relatedLists: [{ list: 'rlo_task', columns: ['lead_id.name'] }] })))).toEqual([]);
    expect(findings(stackOf(lead({ relatedLists: [{ list: 'rlo_task', columns: ['lead_id.nope', 'nope_id.name'] }] })))).toEqual([
      ['error', RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].relatedLists[0].columns[0]'],
      ['error', RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].relatedLists[0].columns[1]'],
    ]);
    const [leaf] = validateRelatedListRefs(stackOf(lead({ relatedLists: [{ list: 'rlo_task', columns: ['lead_id.nope'] }] })));
    expect(leaf.message).toContain('"lead_id.nope" is not a field on object "rlo_lead"');
  });

  it('judges the columns against every child a bare child name names, and leaves a child outside the stack unjudged', () => {
    expect(findings(stackOf(lead({ relatedLists: [{ list: 'rlo_event', columns: ['who_id'] }] })))).toEqual([]);
    expect(findings(stackOf(lead({ relatedLists: [{ list: 'rlo_elsewhere', columns: ['nope'] }] })))).toEqual([]);
  });
});

describe('[#35901] an object extension\'s list placement: its columns are judged as a relatedLists entry\'s are (L2 S4)', () => {
  const findings = (stack: Record<string, unknown>) =>
    validateRelatedListRefs(stack).map((f) => [f.severity, f.rule, f.path]);
  const placing = (place: unknown[], at: 'top' | 'package' = 'top') => {
    const ext = { extend: 'rlo_lead', place };
    return at === 'top'
      ? stackOf(lead(), { objectExtensions: [ext] })
      : stackOf(lead(), { packages: [{ manifest: { objectExtensions: [ext] } }] });
  };

  it('a child field, an injected column and a resolving path are the control', () => {
    expect(findings(placing([{ list: 'rlo_task', columns: ['lead_id', 'created_at', 'lead_id.name'] }]))).toEqual([]);
  });

  it('refuses a column that is no field of the child, at the placement, at the top level and in a package body', () => {
    expect(findings(placing([{ list: 'rlo_task', after: 'rlo_event', columns: ['lead_id', 'nope'] }]))).toEqual([
      ['error', RELATED_LIST_COLUMN_UNKNOWN, 'objectExtensions[0].place[0].columns[1]'],
    ]);
    expect(findings(placing([{ list: 'rlo_task.lead_id', columns: ['lead_id.nope'] }], 'package'))).toEqual([
      ['error', RELATED_LIST_COLUMN_UNKNOWN, 'packages[0].manifest.objectExtensions[0].place[0].columns[0]'],
    ]);
    const [finding] = validateRelatedListRefs(placing([{ list: 'rlo_task', columns: ['nope'] }]));
    expect(finding.message).toContain("Object extension of 'rlo_lead' place[0].columns[0] 'nope' is not a field of 'rlo_task'");
  });

  it('leaves a child outside the stack unjudged, as an entry\'s', () => {
    expect(findings(placing([{ list: 'rlo_elsewhere', columns: ['nope'] }]))).toEqual([]);
  });
});

/**
 * [#40888] A child's record pointer (a `text` field declaring `referenceVia`)
 * is an inbound relationship of every object, at the publish door as at
 * `defineStack`. Each finding row's control differs from it by the pointer.
 */
describe('validateRelatedListRefs — a child that points here through a record pointer', () => {
  const memo = (pointer: Record<string, unknown> = { referenceVia: 'object_name' }) => ({
    name: 'rlo_memo',
    label: 'Memo',
    fields: {
      heading: { type: 'text', label: 'Heading' },
      object_name: { type: 'text', label: 'Related Object' },
      record_id: { type: 'text', label: 'Related To', ...pointer },
    },
  });
  const pointerStack = (parent: Record<string, unknown>, child: Record<string, unknown> = memo()) => ({
    objects: [parent, task, child],
  });

  it('accepts the bare child, child.field and an object entry with child columns, on the whole collection too (control)', () => {
    const stack = pointerStack(lead({ relatedLists: ['rlo_task', 'rlo_memo', 'rlo_memo.record_id', { list: 'rlo_memo', columns: ['heading'] }] }));
    expect(rules(stack)).toEqual([]);
    expect(rules(stack, true)).toEqual([]);
  });

  it('refuses the same child once its text field declares no referenceVia', () => {
    expect(rules(pointerStack(lead({ relatedLists: ['rlo_memo'] }), memo({})), true)).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[0]'],
    ]);
  });

  it('refuses a pointer list placed by a field group: it is never a body table', () => {
    expect(rules(pointerStack(lead({ fieldGroups: [{ key: 'memos', label: 'Memos', relatedList: 'rlo_memo' }] })))).toEqual([
      [RELATED_LIST_GROUP_NOT_BODY, 'objects[0].fieldGroups[0].relatedList'],
    ]);
  });

  // A child holding a master_detail to this object AND a pointer: a bare
  // name keeps meaning the FK, as before pointers counted.
  const call = (extra: Record<string, unknown> = {}) => ({
    name: 'rlo_call',
    label: 'Call',
    fields: {
      lead_id: { type: 'master_detail', label: 'Lead', reference: 'rlo_lead', ...extra },
      object_name: { type: 'text', label: 'Related Object' },
      record_id: { type: 'text', label: 'Related To', referenceVia: 'object_name' },
    },
  });

  it('accepts a field group placing the master_detail of a child that also holds a pointer, as main does', () => {
    expect(rules(pointerStack(lead({ fieldGroups: [{ key: 'calls', label: 'Calls', relatedList: 'rlo_call' }] }), call()))).toEqual([]);
    expect(rules(pointerStack(lead({ relatedLists: ['rlo_call', 'rlo_call.record_id'] }), call()))).toEqual([]);
  });

  it('refuses that group naming the pointer by child.field, with the pointer sentence and hint', () => {
    const findings = validateRelatedListRefs(pointerStack(lead({
      fieldGroups: [{ key: 'calls', label: 'Calls', relatedList: 'rlo_call.record_id' }],
    }), call()));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([[RELATED_LIST_GROUP_NOT_BODY, 'objects[0].fieldGroups[0].relatedList']]);
    expect(findings[0].message).toContain("names a record pointer list ('rlo_call.record_id'), which is never a body table");
    expect(findings[0].hint).not.toContain("relatedList: 'primary'");
  });

  it('counts no pointer whose referenceVia names no other field of the child', () => {
    expect(rules(pointerStack(lead({ relatedLists: ['rlo_memo'] }), memo({ referenceVia: 'missing' })), true)).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[0]'],
    ]);
  });

  it('judges an object entry\'s columns against the pointer child', () => {
    expect(rules(pointerStack(lead({ relatedLists: [{ list: 'rlo_memo', columns: ['nope'] }] })))).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].relatedLists[0].columns[0]'],
    ]);
  });

  it("keeps the activity-stream part's warning: a stream part carrying a pointer names no list", () => {
    const streamPart = { ...memo(), name: 'sys_comment' };
    expect(rules(pointerStack(lead({ relatedLists: ['sys_comment'] }), streamPart), true)).toEqual([
      [RELATED_LIST_STREAM_PART, 'objects[0].relatedLists[0]'],
    ]);
  });

  it('writes the sentence defineStack writes, naming the pointer among the relationships', () => {
    const manifest = { id: 'com.example.rlo', namespace: 'rlo', name: 'rlo', version: '1.0.0', type: 'module' as const };
    const stack = {
      objects: [lead({
        relatedLists: ['rlo_memo.heading'],
        fieldGroups: [
          { key: 'memos', label: 'Memos', relatedList: 'rlo_memo' },
          { key: 'calls', label: 'Calls', relatedList: 'rlo_call' },
        ],
      }), task, memo(), call({ relatedList: false })],
    };
    let issues: readonly string[] = [];
    try {
      defineStack({ manifest, ...stack } as never);
    } catch (e) {
      issues = (e as { issues?: readonly string[] }).issues ?? [];
    }
    const messages = validateRelatedListRefs(stack).map((f) => f.message);
    expect(messages).toHaveLength(3);
    expect(messages[0]).toContain("'rlo_task', 'rlo_call.lead_id', 'rlo_memo', 'rlo_call.record_id'");
    expect(messages[1]).toContain('names a record pointer list');
    expect(messages[2]).toContain("'rlo_call.lead_id' declares relatedList: false");
    expect(issues).toEqual(messages);
  });
});

describe('a placing field group names fields of the child it places (tableColumns, formColumns, amountField)', () => {
  const group = (extra: Record<string, unknown>) => lead({
    fieldGroups: [{ key: 'tasks', label: 'Tasks', relatedList: 'rlo_task', ...extra }],
  });
  const taskWithFields = {
    name: 'rlo_task',
    label: 'Task',
    fields: {
      lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead' },
      qty: { type: 'number', label: 'Qty' },
      price: { type: 'currency', label: 'Price' },
    },
  };
  const run = (parent: Record<string, unknown>) =>
    validateRelatedListRefs({ objects: [parent, taskWithFields, event, note] }).map((f) => [f.rule, f.path]);

  it('tableColumns: a child field passes; a name that is no field is refused, naming parent, group and name', () => {
    expect(run(group({ tableColumns: ['qty', 'price'] }))).toEqual([]);
    expect(run(group({ tableColumns: ['qty', 'nope'] }))).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].fieldGroups[0].tableColumns[1]'],
    ]);
    const [f] = validateRelatedListRefs({ objects: [group({ tableColumns: ['nope'] }), taskWithFields] });
    expect(f.severity).toBe('error');
    expect(f.message).toContain("Object 'rlo_lead' fieldGroups[0] 'tasks'.tableColumns[0] 'nope' is not a field of 'rlo_task'");
  });

  it('formColumns: a child field name passes; a name that is no field is refused', () => {
    expect(run(group({ formColumns: [{ name: 'qty' }, { name: 'price', label: 'P' }] }))).toEqual([]);
    expect(run(group({ formColumns: [{ name: 'qty' }, { name: 'nope' }] }))).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].fieldGroups[0].formColumns[1].name'],
    ]);
  });

  it('amountField: a child field passes; a name that is no field is refused', () => {
    expect(run(group({ amountField: 'price' }))).toEqual([]);
    expect(run(group({ amountField: 'nope' }))).toEqual([[RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].fieldGroups[0].amountField']]);
  });

  it('a dotted name passes where its path resolves from the child, and `child.fk` places the same child', () => {
    expect(run(group({ relatedList: 'rlo_task.lead_id', tableColumns: ['lead_id.name', 'qty'] }))).toEqual([]);
    expect(run(group({ relatedList: 'rlo_task.lead_id', tableColumns: ['lead_id.nope'] }))).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].fieldGroups[0].tableColumns[0]'],
    ]);
  });

  it('a group naming a child outside the stack leaves its names unjudged (control)', () => {
    expect(run(group({ relatedList: 'rlo_elsewhere', tableColumns: ['nope'], amountField: 'nope' }))).toEqual([]);
  });

  it('formColumns[].name and amountField take a plain child field: a dotted path is refused even where it resolves', () => {
    // The same path passes as a read column (control), so only the plain-field requirement refuses it.
    expect(run(group({ relatedList: 'rlo_task.lead_id', tableColumns: ['lead_id.name'] }))).toEqual([]);
    expect(run(group({ relatedList: 'rlo_task.lead_id', formColumns: [{ name: 'qty' }, { name: 'lead_id.name' }], amountField: 'lead_id.name' }))).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].fieldGroups[0].formColumns[1].name'],
      [RELATED_LIST_COLUMN_UNKNOWN, 'objects[0].fieldGroups[0].amountField'],
    ]);
    const [cell, total] = validateRelatedListRefs({
      objects: [group({ formColumns: [{ name: 'lead_id.name' }], amountField: 'lead_id.name' }), taskWithFields],
    });
    expect(cell.severity).toBe('error');
    expect(cell.message).toContain("Object 'rlo_lead' fieldGroups[0] 'tasks'.formColumns[0].name 'lead_id.name' is a dotted path, not a field of 'rlo_task'");
    expect(total.message).toContain("Object 'rlo_lead' fieldGroups[0] 'tasks'.amountField 'lead_id.name' is a dotted path, not a field of 'rlo_task'");
    // A keyless group is named by its position, not by its owner's subject quoted again.
    const [keyless] = validateRelatedListRefs({ objects: [group({ key: undefined, amountField: 'lead_id.name' }), taskWithFields] });
    expect(keyless.message).toContain("Object 'rlo_lead' fieldGroups[0].amountField 'lead_id.name' is a dotted path");
    expect(keyless.message).toContain('the child whose rows the group at fieldGroups[0] places');
  });
});

describe("an object extension's placing groups are judged against the child, the extended object as parent", () => {
  const taskWithFields = {
    name: 'rlo_task',
    label: 'Task',
    fields: {
      lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead' },
      qty: { type: 'number', label: 'Qty' },
      price: { type: 'currency', label: 'Price' },
    },
  };
  const placing = (extra: Record<string, unknown>) => ({ key: 'tasks', label: 'Tasks', relatedList: 'rlo_task', ...extra });
  const run = (extension: Record<string, unknown>, topLevel = true) => {
    const ext = { extend: 'rlo_lead', ...extension };
    const stack = topLevel
      ? { objects: [lead(), taskWithFields], objectExtensions: [ext] }
      : { objects: [lead(), taskWithFields], packages: [{ manifest: { objectExtensions: [ext] } }] };
    return validateRelatedListRefs(stack).map((f) => [f.rule, f.path]);
  };

  it('fieldGroups: child fields pass; a name that is no field, or a dotted entry or total column, is refused', () => {
    expect(run({ fieldGroups: [placing({ tableColumns: ['qty', 'lead_id.name'], formColumns: [{ name: 'qty' }], amountField: 'price' })] })).toEqual([]);
    expect(run({ fieldGroups: [placing({ tableColumns: ['nope'], formColumns: [{ name: 'lead_id.name' }], amountField: 'nope' })] })).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'objectExtensions[0].fieldGroups[0].tableColumns[0]'],
      [RELATED_LIST_COLUMN_UNKNOWN, 'objectExtensions[0].fieldGroups[0].formColumns[0].name'],
      [RELATED_LIST_COLUMN_UNKNOWN, 'objectExtensions[0].fieldGroups[0].amountField'],
    ]);
    const [f] = validateRelatedListRefs({
      objects: [lead(), taskWithFields],
      objectExtensions: [{ extend: 'rlo_lead', fieldGroups: [placing({ tableColumns: ['nope'] })] }],
    });
    expect(f.severity).toBe('error');
    expect(f.message).toContain("Object extension of 'rlo_lead' fieldGroups[0] 'tasks'.tableColumns[0] 'nope' is not a field of 'rlo_task'");
  });

  it('place[].group: child fields pass; a name that is no field is refused, in a package body too', () => {
    expect(run({ place: [{ group: placing({ tableColumns: ['qty'], amountField: 'price' }), after: 'basic' }] })).toEqual([]);
    expect(run({ place: [{ group: placing({ amountField: 'nope' }), after: 'basic' }] })).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'objectExtensions[0].place[0].group.amountField'],
    ]);
    expect(run({ place: [{ group: placing({ formColumns: [{ name: 'lead_id.name' }] }) }] }, false)).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'packages[0].manifest.objectExtensions[0].place[0].group.formColumns[0].name'],
    ]);
  });

  it('refuses a group naming no inbound relationship of the extended object, in fieldGroups and place[].group', () => {
    expect(run({ extend: 'rlo_other', fieldGroups: [placing({ tableColumns: ['nope'] })] })).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'objectExtensions[0].fieldGroups[0].relatedList'],
    ]);
    expect(run({ place: [{ group: placing({ relatedList: 'rlo_task.nope' }) }] }, false)).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'packages[0].manifest.objectExtensions[0].place[0].group.relatedList'],
    ]);
    const [f] = validateRelatedListRefs({
      objects: [lead(), taskWithFields],
      objectExtensions: [{ extend: 'rlo_other', fieldGroups: [placing({})] }],
    });
    expect(f.severity).toBe('error');
    expect(f.where).toBe('object extension of "rlo_other" › fieldGroups');
    expect(f.message).toContain("Object extension of 'rlo_other' fieldGroups[0].relatedList 'rlo_task' matches no inbound relationship of 'rlo_other'");
  });

  it('a child outside the stack is unjudged on the CLI, and refused on the whole collection (control)', () => {
    const elsewhere = { fieldGroups: [placing({ relatedList: 'rlo_elsewhere', amountField: 'nope' })] };
    expect(run(elsewhere)).toEqual([]);
    expect(validateRelatedListRefs(
      { objects: [lead(), taskWithFields], objectExtensions: [{ extend: 'rlo_lead', ...elsewhere }] },
      { wholeCollection: true },
    ).map((f) => [f.rule, f.path])).toEqual([[RELATED_LIST_REF_UNKNOWN, 'objectExtensions[0].fieldGroups[0].relatedList']]);
  });
});

/**
 * [#42462] An extension's placing group that names what it cannot place (an FK
 * whose list is suppressed, or record pointers only) is refused as the
 * object's own group is, the extended object as parent, with the object's
 * sentence opened by the extension's position. The object's sentence is held
 * byte for byte beside it.
 */
describe("an object extension's placing group naming what it cannot place is related-list-group-not-body", () => {
  const hiddenTask = {
    name: 'rlo_task',
    label: 'Task',
    fields: {
      lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead', relatedList: false },
      qty: { type: 'number', label: 'Qty' },
    },
  };
  const memo = {
    name: 'rlo_memo',
    label: 'Memo',
    fields: {
      object_name: { type: 'text', label: 'Related Object' },
      record_id: { type: 'text', label: 'Related To', referenceVia: 'object_name' },
    },
  };
  const group = (relatedList: string) => ({ key: 'tasks', label: 'Tasks', relatedList });
  const findingsOf = (extension: Record<string, unknown>, topLevel = true, child: Record<string, unknown> = hiddenTask) => {
    const ext = { extend: 'rlo_lead', ...extension };
    return validateRelatedListRefs(topLevel
      ? { objects: [lead(), child, memo], objectExtensions: [ext] }
      : { objects: [lead(), child, memo], packages: [{ manifest: { objectExtensions: [ext] } }] });
  };
  const rows = (findings: ReturnType<typeof validateRelatedListRefs>) => findings.map((f) => [f.severity, f.rule, f.path]);

  it('⭐ refuses fieldGroups[i] and place[k].group naming an FK that declares relatedList: false, in a package body too', () => {
    expect(rows(findingsOf({ fieldGroups: [{ key: 'basics', label: 'Basics' }, group('rlo_task')] }))).toEqual([
      ['error', RELATED_LIST_GROUP_NOT_BODY, 'objectExtensions[0].fieldGroups[1].relatedList'],
    ]);
    expect(rows(findingsOf({ place: [{ group: group('rlo_task.lead_id'), after: 'basic' }] }, false))).toEqual([
      ['error', RELATED_LIST_GROUP_NOT_BODY, 'packages[0].manifest.objectExtensions[0].place[0].group.relatedList'],
    ]);
    const [f] = findingsOf({ place: [{ group: group('rlo_task') }] });
    expect(f!.where).toBe('object extension of "rlo_lead" › place');
    expect(f!.message).toBe(
      "Object extension of 'rlo_lead' place[0].group.relatedList 'rlo_task' names a related list that does not exist: " +
        "'rlo_task.lead_id' declares relatedList: false, which derives no related list, so the record page draws " +
        "nothing at the group. Remove relatedList: false from that FK, or remove the group's relatedList.",
    );
    expect(f!.hint).toContain('Remove relatedList: false from the child');
  });

  it('⭐ refuses a group naming record pointers only, with the pointer sentence and hint', () => {
    const [f, ...rest] = findingsOf({ fieldGroups: [group('rlo_memo')] });
    expect(rest).toEqual([]);
    expect([f!.rule, f!.path]).toEqual([RELATED_LIST_GROUP_NOT_BODY, 'objectExtensions[0].fieldGroups[0].relatedList']);
    expect(f!.message).toBe(
      "Object extension of 'rlo_lead' fieldGroups[0].relatedList 'rlo_memo' names a record pointer list ('rlo_memo.record_id'), " +
        "which is never a body table: a field group's relatedList only places a body table, so the record page draws " +
        "nothing at the group. Remove the group's relatedList, and name the list in relatedLists to show it as a tab.",
    );
    expect(f!.hint).toContain('a record pointer list (a text field declaring referenceVia) is never a body table');
  });

  it('places the same groups once the FK derives its list (control)', () => {
    const placeable = { ...hiddenTask, fields: { ...hiddenTask.fields, lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead' } } };
    expect(rows(findingsOf({ fieldGroups: [group('rlo_task')], place: [{ group: group('rlo_task.lead_id') }] }, true, placeable))).toEqual([]);
  });

  it("the object's own group keeps its sentence byte for byte beside the extension's", () => {
    const findings = validateRelatedListRefs({
      objects: [lead({ fieldGroups: [group('rlo_task')] }), hiddenTask, memo],
      objectExtensions: [{ extend: 'rlo_lead', fieldGroups: [group('rlo_task')] }],
    });
    expect(findings.map((f) => [f.rule, f.path, f.message])).toEqual([
      [
        RELATED_LIST_GROUP_NOT_BODY,
        'objects[0].fieldGroups[0].relatedList',
        "Object 'rlo_lead' fieldGroups[0].relatedList 'rlo_task' names a related list that does not exist: " +
          "'rlo_task.lead_id' declares relatedList: false, which derives no related list, so the record page draws " +
          "nothing at the group. Remove relatedList: false from that FK, or remove the group's relatedList.",
      ],
      [
        RELATED_LIST_GROUP_NOT_BODY,
        'objectExtensions[0].fieldGroups[0].relatedList',
        "Object extension of 'rlo_lead' fieldGroups[0].relatedList 'rlo_task' names a related list that does not exist: " +
          "'rlo_task.lead_id' declares relatedList: false, which derives no related list, so the record page draws " +
          "nothing at the group. Remove relatedList: false from that FK, or remove the group's relatedList.",
      ],
    ]);
  });
});

describe('an artifact reports each object extension group once', () => {
  const taskWithFields = {
    name: 'rlo_task',
    label: 'Task',
    fields: { lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead' }, qty: { type: 'number', label: 'Qty' } },
  };
  const ext = {
    extend: 'rlo_lead',
    fieldGroups: [{ key: 'tasks', label: 'Tasks', relatedList: 'rlo_task', tableColumns: ['nope'] }],
    place: [{ group: { key: 'notes', label: 'Notes', relatedList: 'rlo_note' } }, { list: 'rlo_task', columns: ['gone'] }],
  };
  // One finding per site: a group column, a group naming a child with no FK, a placement column.
  const expected = [
    [RELATED_LIST_COLUMN_UNKNOWN, 'packages[0].manifest.objectExtensions[0].fieldGroups[0].tableColumns[0]'],
    [RELATED_LIST_REF_UNKNOWN, 'packages[0].manifest.objectExtensions[0].place[0].group.relatedList'],
    [RELATED_LIST_COLUMN_UNKNOWN, 'packages[0].manifest.objectExtensions[0].place[1].columns[0]'],
  ];

  it('the top level repeating the package body (an artifact) reports from the body only', () => {
    const stack = {
      objects: [lead(), taskWithFields, note],
      objectExtensions: [ext],
      packages: [{ manifest: { objects: [lead(), taskWithFields, note], objectExtensions: [ext] } }],
    };
    expect(validateRelatedListRefs(stack).map((f) => [f.rule, f.path])).toEqual(expected);
  });

  it('a built artifact (composeStacks, the union os build judges) reports one finding per group', () => {
    const base = defineStack({
      manifest: { id: 'com.example.rlo', namespace: 'rlo', name: 'rlo', version: '1.0.0', type: 'app' },
      objects: [lead(), taskWithFields, note],
    } as never);
    const custom = defineStack({
      manifest: {
        id: 'com.example.rlo.custom', namespace: 'rlo', name: 'rlocustom', version: '1.0.0', type: 'module',
        dependencies: { 'com.example.rlo': '^1.0.0' },
      },
      objectExtensions: [{
        extend: 'rlo_lead',
        fieldGroups: [ext.fieldGroups[0], { key: 'notes', label: 'Notes', relatedList: 'rlo_note' }],
      }],
    } as never);
    const composed = composeStacks([base, custom] as never, { manifest: 'preserve' }) as unknown as Record<string, unknown> & {
      packages: Array<{ manifest: Record<string, unknown> }>;
    };
    // The union `os build` judges folds the bodies' collections back to the top level, beside `packages[]`.
    const union = {
      ...composed,
      objects: composed.packages.flatMap((p) => (p.manifest.objects as unknown[] | undefined) ?? []),
      objectExtensions: composed.packages.flatMap((p) => (p.manifest.objectExtensions as unknown[] | undefined) ?? []),
    };
    expect(validateRelatedListRefs(union).map((f) => [f.rule, f.path])).toEqual([
      [RELATED_LIST_COLUMN_UNKNOWN, 'packages[1].manifest.objectExtensions[0].fieldGroups[0].tableColumns[0]'],
      [RELATED_LIST_REF_UNKNOWN, 'packages[1].manifest.objectExtensions[0].fieldGroups[1].relatedList'],
    ]);
  });

  it('a stack with no packages[] reads its top level (control)', () => {
    expect(validateRelatedListRefs({ objects: [lead(), taskWithFields, note], objectExtensions: [ext] })
      .map((f) => [f.rule, f.path.replace('packages[0].manifest.', '')]))
      .toEqual(expected.map(([rule, path]) => [rule, path.replace('packages[0].manifest.', '')]));
  });
});

/**
 * [#42467] The runtime gate keys a `related-list-ref-unknown` finding by its
 * sentence without the spelled inbound list, so a write that adds an inbound
 * relationship does not respell a stored dangling name into a new finding.
 */
describe('relatedListRefStableMessage', () => {
  const project = (extra: Record<string, unknown>[] = []) => ({
    objects: [
      { name: 'pm_project', fields: { title: { type: 'text' } }, relatedLists: ['ghost_list'] },
      ...extra,
    ],
  });
  const messageOf = (stack: Record<string, unknown>) =>
    validateRelatedListRefs(stack, { wholeCollection: true }).find((f) => f.rule === RELATED_LIST_REF_UNKNOWN)!.message;
  const lookupFrom = (name: string) => ({ name, fields: { project_id: { type: 'lookup', reference: 'pm_project' } } });

  it('gives one identity to the same dangling entry whatever inbound relationships its parent has', () => {
    const none = messageOf(project());
    const one = messageOf(project([lookupFrom('leave_task')]));
    const two = messageOf(project([lookupFrom('other'), lookupFrom('leave_task')]));
    expect(none).toContain('it has none');
    expect(one).toContain("the inbound relationships are 'leave_task'");
    expect(new Set([none, one, two]).size).toBe(3);
    expect(new Set([none, one, two].map(relatedListRefStableMessage)).size).toBe(1);
    expect(relatedListRefStableMessage(one)).toContain("'ghost_list' matches no inbound relationship of 'pm_project'");
  });

  it('keeps the entry and the parent in the identity, and leaves any other sentence as it is', () => {
    const ghost = messageOf(project());
    const other = messageOf({ objects: [{ name: 'pm_project', fields: {}, relatedLists: ['ghost_two'] }] });
    expect(relatedListRefStableMessage(ghost)).not.toBe(relatedListRefStableMessage(other));
    expect(relatedListRefStableMessage('A sentence of another rule; it has none.')).toBe('A sentence of another rule; it has none.');
  });
});

/**
 * [#42969] The runtime gate keys a `related-list-group-not-body` finding by its
 * sentence up to the group's entry, so a write that changes which FKs of the
 * named child exist or are hidden does not respell a stored group's finding.
 */
describe('relatedListGroupNotBodyStableMessage', () => {
  const hidden = { type: 'lookup', reference: 'pm_project', relatedList: false };
  const placeable = { type: 'lookup', reference: 'pm_project' };
  const pointer = { object_name: { type: 'text' }, record_id: { type: 'text', referenceVia: 'object_name' } };
  const messageOf = (childFields: Record<string, unknown>, entry = 'pm_task') =>
    validateRelatedListRefs({
      objects: [
        { name: 'pm_project', fields: {}, fieldGroups: [{ key: 'tasks', label: 'Tasks', relatedList: entry }] },
        { name: 'pm_task', fields: childFields },
      ],
    }).find((f) => f.rule === RELATED_LIST_GROUP_NOT_BODY)!.message;

  it('gives one identity to the same group whatever relationships its entry names', () => {
    const sentences = [
      messageOf({ a_id: hidden }),
      messageOf({ a_id: hidden, b_id: placeable }),
      messageOf({ a_id: hidden, b_id: hidden }),
      messageOf(pointer),
    ];
    expect(new Set(sentences).size).toBe(4);
    expect(new Set(sentences.map(relatedListGroupNotBodyStableMessage)).size).toBe(1);
    expect(relatedListGroupNotBodyStableMessage(sentences[0]!)).toContain("Object 'pm_project' fieldGroups[0].relatedList 'pm_task'");
  });

  it('keeps the entry in the identity, and leaves any other sentence as it is', () => {
    const bare = messageOf({ a_id: hidden });
    const dotted = messageOf({ a_id: hidden }, 'pm_task.a_id');
    expect(relatedListGroupNotBodyStableMessage(bare)).not.toBe(relatedListGroupNotBodyStableMessage(dotted));
    const other = "A sentence of another rule names a related list that does not exist: 'x'.";
    expect(relatedListGroupNotBodyStableMessage(other)).toBe(other);
  });
});

describe('[#46178] an entry\'s recordLink names a reference of the child that holds one record', () => {
  const line = {
    name: 'rlo_line',
    label: 'Line',
    fields: {
      lead_id: { type: 'lookup', label: 'Lead', reference: 'rlo_lead' },
      bill: { type: 'lookup', label: 'Bill', reference: 'rlo_note' },
      bills: { type: 'lookup', label: 'Bills', reference: 'rlo_note', multiple: true },
      clerk: { type: 'user', label: 'Clerk' },
      memo: { type: 'text', label: 'Memo' },
      about_id: { type: 'text', label: 'About', referenceVia: 'about_object' },
      about_object: { type: 'text', label: 'About object' },
      // The documented way to write one: the parse fills the target in, a save judges the field before it.
      parent_line: { type: 'tree', label: 'Parent line' },
    },
  };
  const judge = (stack: Record<string, unknown>) =>
    validateRelatedListRefs(stack).map((f) => [f.severity, f.rule, f.path, f.message]);
  const onObject = (recordId: string, list = 'rlo_line') => ({
    objects: [lead({ relatedLists: [{ list, recordLink: { recordId } }] }), line, note],
  });
  const refused = (path: string, part: string) => [['error', RELATED_LIST_COLUMN_UNKNOWN, path, expect.stringContaining(part)]];
  const AT = 'objects[0].relatedLists[0].recordLink.recordId';

  it.each(['bill', 'clerk', 'created_by', 'parent_line'])('accepts %s (control)', (recordId) => {
    expect(judge(onObject(recordId))).toEqual([]);
  });

  it.each([
    ['nope', 'is not a field of \'rlo_line\''],
    ['memo', 'not a reference to a record'],
    ['about_id', 'not a reference to a record'],
    ['bills', 'holds several records'],
    ['lead_id', 'the relationship this list hangs on'],
  ])('refuses %s and says how to write it', (recordId, part) => {
    expect(judge(onObject(recordId, 'rlo_line.lead_id'))).toEqual(refused(AT, part));
    expect(validateRelatedListRefs(onObject(recordId, 'rlo_line.lead_id'))[0].hint).toContain("recordLink: { recordId: '<lookup field>' }");
  });

  it('judges an extension\'s placement and a paired package\'s entry the same way', () => {
    const entry = { list: 'rlo_line', recordLink: { recordId: 'memo' } };
    const extended = (ext: Record<string, unknown>) => ({ objects: [lead(), line, note], objectExtensions: [{ extend: 'rlo_lead', ...ext }] });
    expect(judge(extended({ place: [entry] }))).toEqual(refused('objectExtensions[0].place[0].recordLink.recordId', 'not a reference to a record'));
    expect(judge(extended({ relatedLists: [entry] }))).toEqual(refused('objectExtensions[0].relatedLists[0].recordLink.recordId', 'not a reference to a record'));
  });

  it('refuses the relationship the list hangs on wherever the entry stands, named by its child alone', () => {
    const entry = { list: 'rlo_line', recordLink: { recordId: 'lead_id' } };
    const extended = (ext: Record<string, unknown>) => ({ objects: [lead(), line, note], objectExtensions: [{ extend: 'rlo_lead', ...ext }] });
    const part = 'the relationship this list hangs on';
    expect(judge(onObject('lead_id'))).toEqual(refused(AT, part));
    expect(judge(extended({ place: [entry] }))).toEqual(refused('objectExtensions[0].place[0].recordLink.recordId', part));
    expect(judge(extended({ relatedLists: [entry] }))).toEqual(refused('objectExtensions[0].relatedLists[0].recordLink.recordId', part));
    // With two relationships the bare name is two lists, and in one of them the field leads elsewhere.
    const twice = { ...line, fields: { ...line.fields, other_lead: { type: 'lookup', label: 'Other lead', reference: 'rlo_lead' } } };
    expect(judge({ objects: [lead(), twice, note], objectExtensions: [{ extend: 'rlo_lead', place: [entry] }] })).toEqual([]);
  });

  it('leaves a child outside the stack unjudged', () => {
    expect(judge(onObject('nope', 'rlo_elsewhere'))).toEqual([]);
  });
});
