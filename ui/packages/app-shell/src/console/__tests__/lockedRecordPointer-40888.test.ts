/**
 * objectstack#40888 — "New" from a record page's Tasks / Notes tab opens the
 * child form with the record pointer prefilled to the record and LOCKED
 * (ruling 「预填并锁定」). The console reads the lock off the `formLink` pair
 * (`lockedRecordPointerOf`) and draws it through the form's own definitions
 * (`lockedRecordPointerFields`). A lookup link keeps its editable opening
 * value: each locked row's control differs from it by the pointer alone.
 */
import { describe, expect, it } from 'vitest';
// AppContent's module graph reaches these two through dynamic imports: load
// them during collection, never inside a case's clocked window.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { lockedRecordPointerFields, lockedRecordPointerOf } from '../AppContent';

const taskFields = {
  title: { type: 'text' },
  object_name: { type: 'text', label: 'Related Object' },
  record_id: { type: 'text', label: 'Related To', referenceVia: 'object_name' },
  account_id: { type: 'lookup', reference: 'account' },
};

describe('lockedRecordPointerOf', () => {
  it('locks the pair when the link is a pointer and its object half is seeded beside it', () => {
    expect(lockedRecordPointerOf(taskFields, { record_id: 'a1', object_name: 'account' }))
      .toEqual({ field: 'record_id', via: 'object_name', objectName: 'account', recordId: 'a1' });
    // the array shape of `fields` too
    const asArray = Object.entries(taskFields).map(([name, def]) => ({ name, ...def }));
    expect(lockedRecordPointerOf(asArray, { record_id: 'a1', object_name: 'account' })?.field).toBe('record_id');
  });

  it('locks nothing for a lookup link, a pointer without its object half, or no link (controls)', () => {
    expect(lockedRecordPointerOf(taskFields, { account_id: 'a1' })).toBeUndefined();
    expect(lockedRecordPointerOf(taskFields, { record_id: 'a1' })).toBeUndefined();
    expect(lockedRecordPointerOf(taskFields, { record_id: 'a1', object_name: '' })).toBeUndefined();
    expect(lockedRecordPointerOf(taskFields, undefined)).toBeUndefined();
    // the pointer must be the LINK (the first pair), not a seeded value beside another link
    expect(lockedRecordPointerOf(taskFields, { account_id: 'a1', record_id: 'x', object_name: 'account' })).toBeUndefined();
  });
});

describe('lockedRecordPointerFields', () => {
  it('draws the id half as a read-only lookup to the pair object, and hides the object half', () => {
    const pointer = lockedRecordPointerOf(taskFields, { record_id: 'a1', object_name: 'account' })!;
    expect(lockedRecordPointerFields(pointer, 'Related To', 'This field is read-only.')).toEqual([
      { name: 'record_id', label: 'Related To', type: 'lookup', reference: 'account', readonly: true, description: 'This field is read-only.' },
      { name: 'object_name', type: 'text', hidden: true },
    ]);
  });
});
