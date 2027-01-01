// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D6] What two versions of one definition make together, and what neither can decide alone (#47285). */
// `documents.ts` reaches sources that import these dynamically; loaded here, at collection, and not inside a case's time limit.
import '@objectstack/spec';
import '@objectstack/spec/automation';
import { describe, expect, it } from 'vitest';
import { mergeValues } from './merge-values.js';

const text = (label: string, more = {}) => ({ type: 'text', label, ...more });
const base = {
  name: 'leave_request',
  label: 'Leave request',
  fields: { name: text('Title'), days: { type: 'number', label: 'Days' }, note: text('Note') },
  navigation: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
  columns: ['name', 'days'],
  filter: [{ field: 'status', operator: 'equals', value: 'open' }],
  owner: { type: 'lookup', reference: 'person', label: 'Owner' },
};
const from = (change: (doc: any) => void): Record<string, unknown> => {
  const doc = structuredClone(base);
  change(doc);
  return doc;
};
const keysOf = (doc: Record<string, unknown> | null): string[] => Object.keys(doc!.fields as object);

describe('two sides that changed values of their own', () => {
  it('takes both: a label here, and another label and a new field there', () => {
    const merged = mergeValues(base, from((d) => { d.fields.note.label = 'Reason'; }), from((d) => { d.fields.days.label = 'Days off'; d.fields.stand_in = text('Stand-in'); }));
    expect(merged).toEqual(from((d) => { d.fields.note.label = 'Reason'; d.fields.days.label = 'Days off'; d.fields.stand_in = text('Stand-in'); }));
    expect(keysOf(merged)).toEqual(['name', 'days', 'note', 'stand_in']);
  });

  it('takes both keys of one field, and the same change made twice', () => {
    expect(mergeValues(base, from((d) => { d.fields.note.label = 'Reason'; }), from((d) => { d.fields.note.required = true; d.fields.note.label = 'Reason'; })))
      .toEqual(from((d) => { d.fields.note = text('Reason', { required: true }); }));
  });

  it('takes the fields each side added, those of the files first, each where its side put it', () => {
    const there = from((d) => { const { name, ...rest } = d.fields; d.fields = { name, early: text('Early'), ...rest, theirs: text('Theirs') }; });
    expect(keysOf(mergeValues(base, from((d) => { d.fields.ours = text('Ours'); }), there))).toEqual(['name', 'early', 'days', 'note', 'ours', 'theirs']);
  });

  it('keeps the order of the side that moved fields, and the field the other side added', () => {
    const moved = from((d) => { d.fields = { note: d.fields.note, name: d.fields.name, days: d.fields.days }; });
    const added = from((d) => { d.fields.ours = text('Ours'); });
    expect(keysOf(mergeValues(base, added, moved))).toEqual(['note', 'ours', 'name', 'days']);
    expect(keysOf(mergeValues(base, moved, added))).toEqual(['note', 'ours', 'name', 'days']);
  });

  it('takes what one side removed when the other side left it alone', () => {
    expect(keysOf(mergeValues(base, from((d) => { d.fields.note.label = 'Reason'; }), from((d) => { delete d.fields.days; })))).toEqual(['name', 'note']);
  });

  it('takes the keys of each side of what both made', () => {
    const merged = mergeValues(base, from((d) => { d.fields.stand_in = text('Stand-in', { required: true }); }), from((d) => { d.fields.stand_in = text('Stand-in', { help: 'Who takes over' }); }));
    expect(merged).toEqual(from((d) => { d.fields.stand_in = text('Stand-in', { required: true, help: 'Who takes over' }); }));
  });

  it('takes an element of a named list from each side, also when one side added one', () => {
    const merged = mergeValues(base, from((d) => { d.navigation[1].label = 'Mine'; }), from((d) => { d.navigation[0].label = 'Theirs'; d.navigation.push({ id: 'c', label: 'C' }); }));
    expect(merged!.navigation).toEqual([{ id: 'a', label: 'Theirs' }, { id: 'b', label: 'Mine' }, { id: 'c', label: 'C' }]);
  });
});

describe('what a person has to decide', () => {
  const decisions: Array<[string, (d: any) => void, (d: any) => void]> = [
    ['one value changed to two', (d) => { d.fields.note.label = 'Reason'; }, (d) => { d.fields.note.label = 'Remark'; }],
    ['a field removed on one side and changed on the other', (d) => { delete d.fields.note; }, (d) => { d.fields.note.label = 'Remark'; }],
    ['a field of one name added on both sides', (d) => { d.fields.stand_in = text('A'); }, (d) => { d.fields.stand_in = text('B'); }],
    ['a field of another type there, and its label changed here', (d) => { d.fields.note.label = 'Reason'; }, (d) => { d.fields.note.type = 'select'; }],
    ['the fields moved two ways', (d) => { d.fields = { days: d.fields.days, name: d.fields.name, note: d.fields.note }; }, (d) => { d.fields = { note: d.fields.note, name: d.fields.name, days: d.fields.days }; }],
    ['elements added to one list on both sides', (d) => { d.navigation.push({ id: 'c', label: 'C' }); }, (d) => { d.navigation.push({ id: 'd', label: 'D' }); }],
    ['an element of a list removed on one side and changed on the other', (d) => { d.navigation.pop(); }, (d) => { d.navigation[1].label = 'Theirs'; }],
    ['a list moved here, and an element added to it there', (d) => { d.navigation.reverse(); }, (d) => { d.navigation.push({ id: 'c', label: 'C' }); }],
    ['a value that became a record there, and was changed here', (d) => { d.label = 'Request'; }, (d) => { d.label = { en: 'Leave request' }; }],
    ['another operator here, and another value for it there', (d) => { d.filter[0].operator = 'in'; }, (d) => { d.filter[0].value = 'closed'; }],
    ['a lookup to another object here, and its label changed there', (d) => { d.owner.reference = 'team'; }, (d) => { d.owner.label = 'Person'; }],
    ['a plain list changed on both sides', (d) => { d.columns.push('note'); }, (d) => { d.columns = ['name']; }],
  ];

  it.each(decisions)('%s', (_what, ours, theirs) => {
    expect(mergeValues(base, from(ours), from(theirs))).toBeNull();
    expect(mergeValues(base, from(theirs), from(ours))).toBeNull();
  });

  it.each(decisions)('with a side to take, that is as the side has it, and every other change is in: %s', (_what, ours, theirs) => {
    // Each side changed something else too.
    const here = from((d) => { ours(d); d.icon = 'sun'; });
    const there = from((d) => { theirs(d); d.plural = 'Leave requests'; });
    const both = (side: (d: any) => void): string => JSON.stringify(from((d) => { side(d); d.icon = 'sun'; d.plural = 'Leave requests'; }));
    expect(JSON.stringify(mergeValues(base, here, there, 'ours'))).toBe(both(ours));
    expect(JSON.stringify(mergeValues(base, here, there, 'theirs'))).toBe(both(theirs));
  });
});
