/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chart bound to an object names the groups of every reference field by the
 * related record's title (objectstack#43750). A person field (`user`) and a
 * `tree` field used to fall to the last branch, which read no record and
 * turned the stored id into words.
 */
import { describe, expect, it, vi } from 'vitest';
import { resolveGroupByLabels } from './ObjectChart';

const RECORDS = {
  sys_user: [{ id: 'u_1-a', name: 'Dev Admin' }],
  category: [{ id: 'cat_1-a', name: 'Hardware' }],
} as const;

const FIELDS = {
  assigned_to: { type: 'user', reference: 'sys_user' },
  category: { type: 'tree', reference: 'category' },
  code: { type: 'text' },
};

function source() {
  return {
    find: vi.fn(async (object: keyof typeof RECORDS, params: { $filter: { id: { $in: string[] } } }) => ({
      data: RECORDS[object].filter((r) => params.$filter.id.$in.includes(r.id)),
    })),
    getObjectSchema: vi.fn(async () => ({ nameField: 'name', fields: { name: { type: 'text' } } })),
  };
}

describe('resolveGroupByLabels — every reference field is named by its record', () => {
  it.each([
    ['assigned_to', 'sys_user', 'u_1-a', 'Dev Admin'],
    ['category', 'category', 'cat_1-a', 'Hardware'],
  ])('%s: reads the name from %s and keeps the stored id for a click', async (field, object, id, name) => {
    const ds = source();
    const out = await resolveGroupByLabels([{ [field]: id, n: 2 }], field, { fields: FIELDS }, ds);
    expect(out).toEqual([{ [field]: name, n: 2, [`__raw_${field}`]: id }]);
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(ds.find.mock.calls[0][0]).toBe(object);
  });

  it('keeps the stored id of a person who cannot be read, unchanged', async () => {
    const out = await resolveGroupByLabels([{ assigned_to: 'gone_2-b' }], 'assigned_to', { fields: FIELDS }, source());
    expect(out[0].assigned_to).toBe('gone_2-b');
  });

  it('CONTROL — a text field still reads no record', async () => {
    const ds = source();
    const out = await resolveGroupByLabels([{ code: 'in_progress' }], 'code', { fields: FIELDS }, ds);
    expect(out[0].code).toBe('In Progress');
    expect(ds.find).not.toHaveBeenCalled();
  });
});
