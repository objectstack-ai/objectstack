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

  it('names a row-conditioned lock (a `when`, no editable: true) as a lock on the matching rows only, not read-only', () => {
    const rows = ownFieldRowsBesideModifyAll({
      name: 'deal_desk',
      objects: { deal: { allowRead: true, allowEdit: true, modifyAllRecords: true } },
      fields: { 'deal.amount': { readable: true, when: 'stage in ["approved"]' } },
    });
    expect(rows.map((r) => [r.field, r.protocol19])).toEqual([['deal.amount', 'read-only-where-when-matches']]);
  });

  it('each choice leads to a row the list no longer names, so the next run is quiet', () => {
    // The followed row is DERIVED from the choice text, never mapped by outcome: a
    // choice that spelled a row the list names again would loop, and fail here.
    const follow = (row: Record<string, unknown>, choice: string): Record<string, unknown> => {
      const replace = /change the row to `readable: true, editable: true`( with no `when`)?;/.exec(choice);
      if (replace) {
        // "change the row to X": X is the whole row, so a `when` the row carried does not survive it.
        return { readable: true, editable: true };
      }
      if (/add `editable: true` to the row;/.test(choice)) return { ...row, editable: true };
      if (/remove the row's `when`;/.test(choice)) {
        const { when: _when, ...rest } = row;
        return rest;
      }
      throw new Error(`a choice this test cannot follow: ${choice}`);
    };
    const before: Record<string, Record<string, unknown>> = {
      'contact.a': { readable: false },
      'contact.b': { readable: true },
      'contact.c': { readable: true, when: 'status == "open"' },
      'contact.d': { readable: true, editable: true, when: 'status == "open"' },
    };
    const listed = ownFieldRowsBesideModifyAll({ name: 'x', objects: { contact: MODIFY_ALL }, fields: before });
    expect(listed.map((r) => r.protocol19)).toEqual([
      'hidden', 'read-only', 'read-only-where-when-matches', 'edit-only-where-when-matches',
    ]);
    const after = Object.fromEntries(listed.map((r) => [r.field, follow(before[r.field]!, r.choice)]));
    expect(ownFieldRowsBesideModifyAll({ name: 'x', objects: { contact: MODIFY_ALL }, fields: after })).toEqual([]);
  });

  it('never lists a `*.FIELD` row: no merge reads a wildcard field key', () => {
    expect(ownFieldRowsBesideModifyAll({
      name: 'ops_admin',
      objects: { '*': MODIFY_ALL },
      fields: { '*.salary': { readable: false } },
    })).toEqual([]);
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
