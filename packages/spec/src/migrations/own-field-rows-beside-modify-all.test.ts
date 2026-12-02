// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ownFieldRowsBesideModifyAll` — the own field rows beside Modify All that
 * protocol 19 narrows although `viewAllFields: true` is written beside the bit.
 * One predicate for `os migrate meta --from 18` and the `--stored` review list:
 * each listed case, and each shape that answers on 19 as it did on 18, is
 * pinned here.
 */

import { describe, expect, it } from 'vitest';
import { ownFieldRowsBesideModifyAll } from './own-field-rows-beside-modify-all.js';

const MODIFY_ALL = { allowRead: true, allowEdit: true, viewAllRecords: true, modifyAllRecords: true };

describe('ownFieldRowsBesideModifyAll', () => {
  it('names an own readable: false row beside Modify All: read and edit on 18, hidden on 19', () => {
    const rows = ownFieldRowsBesideModifyAll({
      name: 'hr_manager',
      objects: { contact: MODIFY_ALL },
      fields: { 'contact.salary': { readable: false } },
    });
    expect(rows).toEqual([
      expect.objectContaining({ object: 'contact', field: 'contact.salary', protocol18: 'read-and-edit', protocol19: 'hidden' }),
    ]);
    expect(rows[0]!.choice).toMatch(/otherwise accept the narrowing\.$/);
  });

  it('names a row with no editable: true as read-only, and an editable row with a `when` as a conditional edit', () => {
    const rows = ownFieldRowsBesideModifyAll({
      name: 'hr_manager',
      objects: { contact: { allowRead: true, allowEdit: true, modifyAllRecords: true } },
      fields: {
        'contact.grade': { readable: true },
        'contact.bonus': { readable: true, editable: false },
        'contact.notes': { readable: true, editable: true, when: 'status == "open"' },
        // What 18 gave through this set: not listed.
        'contact.phone': { readable: true, editable: true },
      },
    });
    expect(rows.map((r) => [r.field, r.protocol19])).toEqual([
      ['contact.grade', 'read-only'],
      ['contact.bonus', 'read-only'],
      ['contact.notes', 'edit-only-where-when-matches'],
    ]);
  });

  it('reads a row of an object the set does not name against its `*` entry', () => {
    const rows = ownFieldRowsBesideModifyAll({
      name: 'ops_admin',
      objects: { '*': MODIFY_ALL, account: { allowRead: true } },
      fields: {
        'contact.salary': { readable: false },
        // The explicit entry is the set's whole answer for `account`: no Modify All there.
        'account.revenue': { readable: false },
      },
    });
    expect(rows.map((r) => [r.object, r.field])).toEqual([['*', 'contact.salary']]);
  });

  it('lists nothing for View All alone: its own rows already bound on 18', () => {
    expect(ownFieldRowsBesideModifyAll({
      name: 'auditor',
      objects: { contact: { allowRead: true, viewAllRecords: true } },
      fields: { 'contact.salary': { readable: false }, 'contact.grade': { readable: true } },
    })).toEqual([]);
  });

  it('lists nothing for an entry whose author already wrote `viewAllFields`, either way: the conversion leaves it alone', () => {
    for (const viewAllFields of [true, false]) {
      expect(ownFieldRowsBesideModifyAll({
        name: 'hr_manager',
        objects: { contact: { ...MODIFY_ALL, viewAllFields } },
        fields: { 'contact.salary': { readable: false } },
      })).toEqual([]);
    }
  });

  it('answers an empty list for a body that is not a set, or a set with no field rows', () => {
    expect(ownFieldRowsBesideModifyAll(null)).toEqual([]);
    expect(ownFieldRowsBesideModifyAll([])).toEqual([]);
    expect(ownFieldRowsBesideModifyAll({ name: 'x', objects: { contact: MODIFY_ALL } })).toEqual([]);
  });
});
