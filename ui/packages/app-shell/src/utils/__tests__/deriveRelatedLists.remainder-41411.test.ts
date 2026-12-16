/**
 * objectstack#41411 — the bare `relatedLists` entry `'*'` ("the remaining
 * lists here, in default order"): naming one list no longer takes over the
 * tab list. Every list no other entry names is derived at `'*'`, as the
 * undeclared page derives it; entries before `'*'` come first, entries after
 * it last. Each case's control is the same parent with `'*'` left out.
 */
import { describe, it, expect } from 'vitest';
import { deriveRelatedLists, resolveRelatedListOrder } from '../deriveRelatedLists';

const lead = { name: 'lead', label: 'Lead', fields: { name: { type: 'text' } } };
const note = { name: 'note', label: 'Note', fields: { lead: { type: 'master_detail', reference: 'lead' } } };
const task = { name: 'task', label: 'Task', fields: { lead_id: { type: 'lookup', reference: 'lead' } } };
const event = {
  name: 'event',
  label: 'Event',
  fields: {
    who_id: { type: 'lookup', reference: 'lead', label: 'Who' },
    related_to: { type: 'lookup', reference: 'lead', label: 'Related To' },
  },
};
const registry = [lead, note, task, event];

const ids = (parent: Record<string, unknown>, objects: Record<string, unknown>[] = registry) =>
  deriveRelatedLists(parent, objects).map((r) => `${r.childObject}.${r.referenceField}`);

describe("relatedLists '*' — the remaining lists, in default order (objectstack#41411)", () => {
  it("['*'] derives exactly what no relatedLists derives", () => {
    expect(deriveRelatedLists({ ...lead, relatedLists: ['*'] }, registry)).toEqual(deriveRelatedLists(lead, registry));
    expect(ids({ ...lead, relatedLists: ['*'] })).toEqual(['note.lead', 'task.lead_id', 'event.who_id', 'event.related_to']);
  });

  it("[{ list: 'a', label: 'X' }, '*'] draws a first, titled X, then every other list", () => {
    const lists = deriveRelatedLists({ ...lead, relatedLists: [{ list: 'task', label: 'To do' }, '*'] }, registry);
    expect(lists.map((r) => `${r.childObject}.${r.referenceField}`)).toEqual([
      'task.lead_id', 'note.lead', 'event.who_id', 'event.related_to',
    ]);
    expect(lists[0].title).toBe('To do');
    // Control: without '*', naming one list takes over the tab list.
    expect(ids({ ...lead, relatedLists: [{ list: 'task', label: 'To do' }] })).toEqual(['task.lead_id']);
  });

  it('a child added later shows at * without an edit', () => {
    const declared = { ...lead, relatedLists: ['task', '*'] };
    const later = { name: 'quote', label: 'Quote', fields: { lead: { type: 'lookup', reference: 'lead' } } };
    expect(ids(declared, [...registry, later])).toEqual([
      'task.lead_id', 'note.lead', 'event.who_id', 'event.related_to', 'quote.lead',
    ]);
    expect(ids({ ...lead, relatedLists: ['task'] }, [...registry, later])).toEqual(['task.lead_id']);
  });

  it('entries after * come after the remaining lists', () => {
    expect(ids({ ...lead, relatedLists: ['event.related_to', '*', 'note'] })).toEqual([
      'event.related_to', 'task.lead_id', 'event.who_id', 'note.lead',
    ]);
    expect(resolveRelatedListOrder(
      [{ childObject: 'a', referenceField: 'x' }, { childObject: 'b', referenceField: 'x' }, { childObject: 'c', referenceField: 'x' }],
      ['*', 'a'],
    ).map((l) => l.childObject)).toEqual(['b', 'c', 'a']);
  });

  it('a group-placed master_detail table keeps the tab it has on the undeclared page', () => {
    const placing = { ...lead, fieldGroups: [{ key: 'notes', relatedList: 'note' }] };
    const keeps = (parent: Record<string, unknown>) =>
      deriveRelatedLists(parent, registry).find((r) => r.childObject === 'note')?.keepsTab;
    expect(keeps(placing)).toBe(true);
    expect(keeps({ ...placing, relatedLists: ['task', '*'] })).toBe(true);
    // Control: a declared list without '*' takes its tab away.
    expect(keeps({ ...placing, relatedLists: ['task'] })).toBeUndefined();
  });

  it("relatedList: false still hides a list '*' would draw", () => {
    const hiddenTask = { ...task, fields: { lead_id: { type: 'lookup', reference: 'lead', relatedList: false } } };
    expect(ids({ ...lead, relatedLists: ['*'] }, [lead, note, hiddenTask])).toEqual(['note.lead']);
  });

  it('a record pointer list still shows only where an entry names it', () => {
    const sysTask = {
      name: 'sys_task',
      label: 'Task',
      fields: { record_id: { type: 'text', referenceVia: 'object_name' }, object_name: { type: 'text' } },
    };
    const objects = [...registry, sysTask];
    expect(ids({ ...lead, relatedLists: ['*'] }, objects)).not.toContain('sys_task.record_id');
    expect(ids({ ...lead, relatedLists: ['*', 'sys_task'] }, objects)).toContain('sys_task.record_id');
  });
});
