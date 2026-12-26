// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41280 — the permission-set pages' pure rules: what the server
 * serves is read, never summed; the editor's edits keep the schema's
 * implications; the guard asks the spec predicate.
 */

import '@objectstack/spec/security';
import { describe, expect, it } from 'vitest';
import {
  anchorGuardOf,
  anchorsOf,
  definitionsDiffer,
  generatedSetName,
  isValidSetName,
  newRuleName,
  setHolderCountOf,
  simpleRuleOf,
  usingOf,
  withAppVisibility,
  fieldConditionOf,
  withConditionalFieldAccess,
  withFieldAccess,
  withFieldCondition,
  withObjectBulk,
  withObjectFlag,
  withObjectScope,
  withRecordRule,
  withoutRecordRule,
  fieldRowsOf,
  restrictedFieldCount,
  type SetDefinition,
} from './permissionSetsModel.js';
import { ownDeleteCellOf } from '../../metadata-admin/permission-slice';

const base = (over: Partial<SetDefinition> = {}): SetDefinition => ({ name: 's', objects: { a: { allowRead: true } }, ...over });

describe('served usage', () => {
  it('a count nobody served is null, never 0; anchors come from the served positions', () => {
    expect(setHolderCountOf({ name: 's', _holderCount: null })).toBeNull();
    expect(setHolderCountOf({ name: 's' })).toBeNull();
    expect(setHolderCountOf({ name: 's', _holderCount: 0 })).toBe(0);
    expect(anchorsOf({ name: 's', _usedByPositions: ['everyone', 'x', 'guest'] })).toEqual(['everyone', 'guest']);
  });
});

describe('object edits keep the schema\'s implications', () => {
  it('edit, delete, export and transfer need read; read off clears them', () => {
    const on = withObjectFlag(base({ objects: {} }), 'a', 'allowEdit', true);
    expect(on.objects!.a).toMatchObject({ allowEdit: true, allowRead: true });
    const off = withObjectFlag(withObjectFlag(on, 'a', 'allowExport', true), 'a', 'allowRead', false);
    expect(off.objects!.a).toMatchObject({ allowRead: false, allowEdit: false, allowExport: false });
  });

  it('modify all implies view all, read and delete, and drops the depths it overrides', () => {
    const scoped = withObjectScope(withObjectScope(base(), 'a', 'readScope', 'unit'), 'a', 'writeScope', 'own');
    const all = withObjectFlag(scoped, 'a', 'modifyAllRecords', true);
    expect(all.objects!.a).toMatchObject({ modifyAllRecords: true, viewAllRecords: true, allowRead: true, allowDelete: true });
    expect(all.objects!.a).not.toHaveProperty('readScope');
    expect(all.objects!.a).not.toHaveProperty('writeScope');
    expect(withObjectFlag(all, 'a', 'viewAllRecords', false)).toEqual(scoped);
  });

  it('unticking View All / Modify All brings back the depth the row had, and the ticked body carries none', () => {
    const scoped = withObjectScope(withObjectScope(withObjectFlag(base(), 'a', 'allowEdit', true), 'a', 'readScope', 'org'), 'a', 'writeScope', 'own');
    // View All alone: the read depth goes, the write depth stays, and comes back on untick.
    const viewAll = withObjectFlag(scoped, 'a', 'viewAllRecords', true);
    expect(JSON.parse(JSON.stringify(viewAll)).objects.a).not.toHaveProperty('readScope');
    expect(viewAll.objects!.a.writeScope).toBe('own');
    expect(withObjectFlag(viewAll, 'a', 'viewAllRecords', false).objects!.a).toMatchObject({ readScope: 'org', writeScope: 'own' });
    // Modify All: both go; unticking it brings both back, with View All off as it was.
    const all = withObjectFlag(scoped, 'a', 'modifyAllRecords', true);
    const saved = JSON.parse(JSON.stringify(all)).objects.a;
    expect(saved).not.toHaveProperty('readScope');
    expect(saved).not.toHaveProperty('writeScope');
    const noModify = withObjectFlag(all, 'a', 'modifyAllRecords', false);
    expect(noModify).toEqual(scoped);
    // View All ticked first is the administrator's: it stays on, and holds the read depth until it goes.
    const under = withObjectFlag(withObjectFlag(viewAll, 'a', 'modifyAllRecords', true), 'a', 'modifyAllRecords', false);
    expect(under.objects!.a).toMatchObject({ viewAllRecords: true, writeScope: 'own' });
    expect(under.objects!.a).not.toHaveProperty('readScope');
    expect(withObjectFlag(under, 'a', 'viewAllRecords', false).objects!.a).toMatchObject({ readScope: 'org', writeScope: 'own', viewAllRecords: false });
    // Unticking View All under Modify All clears both and restores both; the round trip is not a change.
    const both = withObjectFlag(all, 'a', 'viewAllRecords', false);
    expect(both.objects!.a).toMatchObject({ readScope: 'org', writeScope: 'own' });
    expect(definitionsDiffer(withObjectFlag(viewAll, 'a', 'viewAllRecords', false), { ...scoped, objects: { a: { ...scoped.objects!.a, viewAllRecords: false, modifyAllRecords: false } } })).toBe(false);
  });

  describe('Modify All ticked and unticked', () => {
    const tick = (def: SetDefinition) => withObjectFlag(def, 'a', 'modifyAllRecords', true);
    const untick = (def: SetDefinition) => withObjectFlag(def, 'a', 'modifyAllRecords', false);
    const row = (grant: Record<string, unknown>) => base({ objects: { a: grant } });

    it.each([
      ['keys left out', { allowRead: true, readScope: 'own' }],
      ['keys spelled false', { allowRead: true, allowDelete: false, viewAllRecords: false, modifyAllRecords: false, readScope: 'own' }],
      ['no read', { allowCreate: true }],
      ['delete and a write depth of its own', { allowRead: true, allowEdit: true, allowDelete: true, writeScope: 'unit' }],
      ['View All of its own', { allowRead: true, viewAllRecords: true }],
    ])('leaves the row as it was and no unsaved change: %s', (_name, grant) => {
      const start = row(grant);
      const back = untick(tick(start));
      expect(back).toEqual(start);
      expect(definitionsDiffer(start, back)).toBe(false);
      // A second round reads the same start.
      expect(untick(tick(back))).toEqual(start);
    });

    it('goes back the same when View All or Delete is the box that turns Modify All off', () => {
      const start = row({ allowRead: true, readScope: 'own' });
      expect(withObjectFlag(tick(start), 'a', 'viewAllRecords', false)).toEqual(start);
      expect(withObjectFlag(tick(start), 'a', 'allowDelete', false)).toEqual(start);
      // A box the row already had on, unticked, is off: only what the tick added goes back.
      const own = row({ allowRead: true, allowDelete: true });
      expect(withObjectFlag(tick(own), 'a', 'allowDelete', false).objects!.a).toEqual({ allowRead: true, allowDelete: false });
    });

    it('keeps what the administrator ticks in between, with the read it needs', () => {
      const back = untick(withObjectFlag(tick(row({ allowCreate: true })), 'a', 'allowEdit', true));
      expect(back.objects!.a).toEqual({ allowCreate: true, allowEdit: true, allowRead: true });
    });

    it('keeps the ticked body to the keys the schema names, and a stored Modify All unticks alone', () => {
      expect(JSON.parse(JSON.stringify(tick(row({ allowRead: true })))).objects.a).toEqual({
        allowRead: true,
        allowDelete: true,
        viewAllRecords: true,
        modifyAllRecords: true,
      });
      const stored = { allowRead: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true };
      expect(untick(row(stored)).objects!.a).toEqual({ ...stored, modifyAllRecords: false });
    });
  });

  it('a row ticked with no depth comes back with the default, and a depth chosen after the untick is kept', () => {
    const def = withObjectFlag(withObjectFlag(base(), 'a', 'viewAllRecords', true), 'a', 'viewAllRecords', false);
    expect(def.objects!.a).not.toHaveProperty('readScope');
    const scoped = withObjectScope(base(), 'a', 'readScope', 'unit');
    const unticked = withObjectFlag(withObjectFlag(scoped, 'a', 'viewAllRecords', true), 'a', 'viewAllRecords', false);
    const chosen = withObjectScope(unticked, 'a', 'readScope', 'own');
    expect(withObjectFlag(chosen, 'a', 'allowCreate', true).objects!.a.readScope).toBe('own');
  });

  it('the object default is the key left out', () => {
    expect(withObjectScope(withObjectScope(base(), 'a', 'readScope', 'org'), 'a', 'readScope', undefined).objects!.a).not.toHaveProperty('readScope');
  });
});

describe('field limits', () => {
  it('read-only and hidden fields are rows; full access removes the row', () => {
    let def = withFieldAccess(base(), 'a', 'salary', 'none');
    def = withFieldAccess(def, 'a', 'region', 'read');
    expect(restrictedFieldCount(def, 'a')).toBe(2);
    expect(fieldRowsOf(def, 'a').get('salary')).toEqual({ readable: false, editable: false });
    def = withFieldAccess(def, 'a', 'salary', 'edit');
    expect(restrictedFieldCount(def, 'a')).toBe(1);
    expect(def.fields).not.toHaveProperty('a.salary');
  });
});

describe('record rules the dropdowns express', () => {
  it('a comparison with one current-user field is simple; anything else is shown as written', () => {
    expect(simpleRuleOf({ name: 'r', object: 'a', operation: 'select', using: 'owner_id == current_user.id' })).toEqual({
      field: 'owner_id',
      op: '==',
      userField: 'id',
    });
    expect(simpleRuleOf({ name: 'r', object: 'a', operation: 'select', using: "status == 'open'" })).toBeNull();
    expect(simpleRuleOf({ name: 'r', object: 'a', operation: 'delete', using: 'owner_id == current_user.id' })).toBeNull();
    expect(usingOf({ field: 'region', op: '!=', userField: 'email' })).toBe('region != current_user.email');
  });

  it('names are unique in the set; a rule is replaced in place and removed by name', () => {
    let def = withRecordRule(base(), { name: newRuleName(base(), 'a', 'owner_id'), object: 'a', operation: 'select', using: 'owner_id == current_user.id' });
    expect(newRuleName(def, 'a', 'owner_id')).toBe('a_owner_id_2');
    def = withRecordRule(def, { name: 'a_owner_id_1', object: 'a', operation: 'select', using: 'owner_id != current_user.id' }, 'a_owner_id_1');
    expect(def.rowLevelSecurity).toHaveLength(1);
    expect(withoutRecordRule(def, 'a_owner_id_1').rowLevelSecurity).toEqual([]);
  });
});

describe('"delete their own" (objectstack#40588)', () => {
  const row = (r: Record<string, unknown>) => base({ objects: { a: r } });
  const own = { allowRead: true, allowDeleteOwn: true, allowRestoreOwnDeleted: true };

  it('is given with read and its restore, and withdrawn with its restore', () => {
    const on = withObjectFlag(row({}), 'a', 'allowDeleteOwn', true);
    expect(on.objects!.a).toEqual(own);
    expect(withObjectFlag(on, 'a', 'allowDeleteOwn', false).objects!.a).toEqual({ allowRead: true, allowDeleteOwn: false, allowRestoreOwnDeleted: false });
  });

  it('read turned off clears it, and writes no key on a row that never had it', () => {
    expect(withObjectFlag(row(own), 'a', 'allowRead', false).objects!.a).toMatchObject({ allowDeleteOwn: false, allowRestoreOwnDeleted: false });
    expect(withObjectFlag(row({ allowRead: true }), 'a', 'allowRead', false).objects!.a).not.toHaveProperty('allowDeleteOwn');
  });

  it('is kept under Delete, which covers it, and its restore is not taken from a row that deletes', () => {
    const both = withObjectFlag(row(own), 'a', 'allowDelete', true);
    expect(ownDeleteCellOf(both.objects!.a)).toBe('implied');
    expect(both.objects!.a).toMatchObject(own);
    expect(withObjectFlag(both, 'a', 'allowDeleteOwn', false).objects!.a).toMatchObject({ allowDelete: true, allowRestoreOwnDeleted: true });
    expect(ownDeleteCellOf(withObjectFlag(both, 'a', 'allowDelete', false).objects!.a)).toBe('granted');
  });

  it('the shortcuts: `read` and `none` withdraw it, `crud` and `all` leave the stored key', () => {
    expect(withObjectBulk(row(own), 'a', 'read').objects!.a).toMatchObject({ allowRead: true, allowDeleteOwn: false, allowRestoreOwnDeleted: false });
    expect(withObjectBulk(row(own), 'a', 'none').objects!.a).toEqual({});
    for (const action of ['crud', 'all'] as const) {
      expect(withObjectBulk(row(own), 'a', action).objects!.a).toMatchObject(own);
      expect(withObjectBulk(row({}), 'a', action).objects!.a).not.toHaveProperty('allowDeleteOwn');
    }
  });

  it('is never written on the all-objects entry', () => {
    const all = base({ objects: { '*': { allowRead: true } } });
    expect(withObjectFlag(all, '*', 'allowDeleteOwn', true)).toBe(all);
  });

  it('survives every edit of its row and of the set around it', () => {
    const start = base({ objects: { a: own, b: { allowRead: true } } });
    const edits: Array<(def: SetDefinition) => SetDefinition> = [
      (def) => withObjectFlag(def, 'a', 'allowEdit', true),
      (def) => withObjectFlag(def, 'a', 'allowDelete', true),
      (def) => withObjectFlag(def, 'a', 'allowDelete', false),
      (def) => withObjectFlag(def, 'b', 'allowDelete', true),
      (def) => withObjectBulk(def, 'a', 'crud'),
      (def) => withObjectScope(def, 'a', 'writeScope', 'unit'),
      (def) => withAppVisibility(def, 'sales', 'hidden'),
    ];
    const end = edits.reduce((def, edit) => {
      const next = edit(def);
      expect(next.objects!.a).toMatchObject({ allowDeleteOwn: true, allowRestoreOwnDeleted: true });
      return next;
    }, start);
    expect(end.objects!.b).not.toHaveProperty('allowDeleteOwn');
  });
});

describe('the anchor guard asks the spec predicate', () => {
  it('全体成员 may be given the delete of one\'s own records; 访客 may not', () => {
    const own = base({ objects: { a: { allowRead: true, allowDeleteOwn: true } } });
    expect(anchorGuardOf(own, ['everyone'], [])).toBeNull();
    expect(anchorGuardOf(own, ['guest'], [])).toEqual({ anchor: 'guest', bit: { kind: 'guest_delete_own', object: 'a' } });
  });

  it('全体成员 refuses delete; 访客 refuses edit; a plain read passes', () => {
    const del = withObjectFlag(base(), 'a', 'allowDelete', true);
    expect(anchorGuardOf(del, ['everyone'], [])).toEqual({ anchor: 'everyone', bit: { kind: 'delete_transfer', object: 'a' } });
    const edit = withObjectFlag(base(), 'a', 'allowEdit', true);
    expect(anchorGuardOf(edit, ['everyone'], [])).toBeNull();
    expect(anchorGuardOf(edit, ['guest'], [])?.bit.kind).toBe('guest_edit');
    expect(anchorGuardOf(base(), ['everyone', 'guest'], [])).toBeNull();
  });

  it('全体成员 and 访客 refuse managing the recycle bin, the purge grant (ADR-0090 D5)', () => {
    const purge = base({ objects: { a: { allowRead: true, manageRecycleBin: true } } });
    const bit = { kind: 'delete_transfer', object: 'a' };
    expect(anchorGuardOf(purge, ['everyone'], [])).toEqual({ anchor: 'everyone', bit });
    expect(anchorGuardOf(purge, ['guest'], [])).toEqual({ anchor: 'guest', bit });
  });

  it('an app-declared capability is excused for 全体成员; a platform one never is', () => {
    expect(anchorGuardOf(base({ systemPermissions: ['crm.approve'] }), ['everyone'], ['crm.approve'])).toBeNull();
    expect(anchorGuardOf(base({ systemPermissions: ['crm.approve'] }), ['everyone'], [])?.bit.kind).toBe('system_permissions');
    expect(anchorGuardOf(base({ systemPermissions: ['manage_users'] }), ['everyone'], ['manage_users'])?.bit.kind).toBe('system_permissions');
  });
});

describe('the draft', () => {
  it('key order is not a change; an app left unset is', () => {
    expect(definitionsDiffer({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(false);
    const shown = withAppVisibility(base(), 'crm', 'visible');
    expect(definitionsDiffer(base(), shown)).toBe(true);
    expect(definitionsDiffer(base({ tabPermissions: {} }), withAppVisibility(shown, 'crm', 'unset'))).toBe(false);
  });

  it('a generated name is always a valid metadata name', () => {
    expect(generatedSetName('South China Export')).toBe('permset_south_china_export');
    const zh = generatedSetName('华南导出', () => 0.5);
    expect(zh).toMatch(/^permset_[a-z0-9]+$/);
    expect(isValidSetName(zh)).toBe(true);
    expect(isValidSetName('Bad Name')).toBe(false);
  });
});

describe('[objectstack#45242] withObjectBulk: a whole row at once', () => {
  const def = (row: Record<string, unknown>) => ({ name: 's', objects: { a: row, b: { allowRead: true } } }) as SetDefinition;
  const rowAfter = (row: Record<string, unknown>, action: Parameters<typeof withObjectBulk>[2]) =>
    withObjectBulk(def(row), 'a', action).objects?.a;
  const granted = (row: Record<string, unknown> | undefined) =>
    Object.keys(row ?? {}).filter((key) => row?.[key] === true).sort();

  it('grants what each shortcut names, and clears what it does not', () => {
    expect(granted(rowAfter({}, 'read'))).toEqual(['allowRead']);
    expect(granted(rowAfter({ allowRead: true, allowDelete: true, modifyAllRecords: true, viewAllRecords: true }, 'read'))).toEqual(['allowRead']);
    expect(granted(rowAfter({ allowTransfer: true }, 'crud'))).toEqual(['allowCreate', 'allowDelete', 'allowEdit', 'allowRead']);
    expect(granted(rowAfter({}, 'all'))).toEqual(
      ['allowCreate', 'allowDelete', 'allowEdit', 'allowRead', 'allowTransfer', 'modifyAllRecords', 'viewAllRecords'],
    );
  });

  it('never turns Export on, and keeps one already on', () => {
    expect(rowAfter({}, 'all')?.allowExport).not.toBe(true);
    expect(rowAfter({ allowRead: true, allowExport: true }, 'crud')?.allowExport).toBe(true);
  });

  it('keeps the depths of the row on a shortcut that leaves them meaning something', () => {
    expect(rowAfter({ allowRead: true, readScope: 'own' }, 'crud')).toMatchObject({ readScope: 'own' });
  });

  it('empties the row on none, and touches no other object', () => {
    const next = withObjectBulk(def({ allowRead: true, readScope: 'own', allowExport: true }), 'a', 'none');
    expect(next.objects).toEqual({ a: {}, b: { allowRead: true } });
  });
});

describe('[objectstack#45242] a field entry with a row condition', () => {
  const when = 'status == "approved"';
  const def = (row: Record<string, unknown>) => ({ name: 's', fields: { 'a.f': row, 'a.g': { readable: true } } }) as SetDefinition;
  const rowOf = (next: SetDefinition) => next.fields?.['a.f'];
  const locked = { readable: true, editable: false, when };

  it('is written and read on a row the set names, and a blank one is taken off', () => {
    const next = withFieldCondition(def({ readable: true, editable: false }), 'a', 'f', when);
    expect(rowOf(next)).toEqual(locked);
    expect(fieldConditionOf(next, 'a', 'f')).toBe(when);
    expect(rowOf(withFieldCondition(next, 'a', 'f', '  '))).toEqual({ readable: true, editable: false });
    expect(fieldConditionOf(next, 'a', 'g')).toBe('');
    const unnamed = def(locked);
    expect(withFieldCondition(unnamed, 'a', 'other', when)).toBe(unnamed);
  });

  it('survives its Edit box either way, and goes with Read', () => {
    const editable = withConditionalFieldAccess(def(locked), 'a', 'f', 'edit');
    expect(rowOf(editable)).toEqual({ readable: true, editable: true, when });
    expect(rowOf(withConditionalFieldAccess(editable, 'a', 'f', 'read'))).toEqual(locked);
    expect(rowOf(withConditionalFieldAccess(def(locked), 'a', 'f', 'none'))).toEqual({ readable: false, editable: false });
  });

  it('CONTROL — a row with no condition follows its boxes as withFieldAccess has them', () => {
    for (const access of ['edit', 'read', 'none'] as const) {
      const plain = def({ readable: true, editable: false });
      expect(withConditionalFieldAccess(plain, 'a', 'f', access)).toEqual(withFieldAccess(plain, 'a', 'f', access));
    }
  });
});
