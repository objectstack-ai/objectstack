// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ObjectExtensionSchema, ObjectFieldGroupSchema, ObjectSchema } from './object.zod';

/**
 * `fieldGroups[].detailEditableWhilePendingReason` (#48061): why the rows of
 * the table a group places may stay editable while an approval locks the
 * record. The authoring checks read it; the schema refuses the two spellings
 * that acknowledge nothing.
 */
const REASON = 'A hook on the expense refuses changes while its report waits';
const KEY = 'detailEditableWhilePendingReason';
const placing = { key: 'lines', label: 'Lines', relatedList: 'hr_expense' };

describe('ObjectFieldGroupSchema.detailEditableWhilePendingReason', () => {
  it('is kept as written on a group that places a related list, and has no default', () => {
    expect(ObjectFieldGroupSchema.parse({ ...placing, [KEY]: REASON })[KEY]).toBe(REASON);
    expect(KEY in ObjectFieldGroupSchema.parse(placing)).toBe(false);
  });

  it.each(['', '   ', '\n\t'])('refuses a blank reason (%j), at the key, and says what to do', (blank) => {
    const res = ObjectFieldGroupSchema.safeParse({ ...placing, [KEY]: blank });
    expect(res.success).toBe(false);
    expect(res.error!.issues.map((i) => i.path)).toEqual([[KEY]]);
    expect(res.error!.issues[0]!.message).toContain('approval-detail-editable-while-pending');
  });

  it('refuses a reason on a group without relatedList, naming the group', () => {
    const res = ObjectFieldGroupSchema.safeParse({ key: 'basic', label: 'Basic', [KEY]: REASON });
    expect(res.success).toBe(false);
    expect(res.error!.issues.map((i) => i.path)).toEqual([[KEY]]);
    expect(res.error!.issues[0]!.message).toContain("Field group 'basic' places no related list");
  });

  it.each([true, 1, null])('refuses a reason that is not text (%j)', (value) => {
    expect(ObjectFieldGroupSchema.safeParse({ ...placing, [KEY]: value }).success).toBe(false);
  });

  it('locates the refusal under the object, and survives the object parse', () => {
    const object = (group: object) => ({
      name: 'hr_expense_report',
      fields: { name: { type: 'text', label: 'Name' } },
      fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['name'] }, group],
    });
    expect(ObjectSchema.parse(object({ ...placing, [KEY]: REASON })).fieldGroups?.[1]?.[KEY]).toBe(REASON);
    const res = ObjectSchema.safeParse(object({ ...placing, [KEY]: ' ' }));
    expect(res.error!.issues.map((i) => i.path.join('.'))).toContain(`fieldGroups.1.${KEY}`);
  });

  it('is accepted on a group an extension places', () => {
    const res = ObjectExtensionSchema.safeParse({
      extend: 'hr_expense_report',
      place: [{ group: { ...placing, [KEY]: REASON } }],
    });
    expect(res.error?.issues ?? []).toEqual([]);
  });
});
