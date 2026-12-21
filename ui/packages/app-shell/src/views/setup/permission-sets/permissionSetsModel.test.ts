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
  withFieldAccess,
  withObjectFlag,
  withObjectScope,
  withRecordRule,
  withoutRecordRule,
  fieldRowsOf,
  restrictedFieldCount,
  type SetDefinition,
} from './permissionSetsModel.js';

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
    expect(withObjectFlag(all, 'a', 'viewAllRecords', false).objects!.a.modifyAllRecords).toBe(false);
  });

  it('unticking View All / Modify All brings back the depth the row had, and the ticked body carries none', () => {
    const scoped = withObjectScope(withObjectScope(withObjectFlag(base(), 'a', 'allowEdit', true), 'a', 'readScope', 'org'), 'a', 'writeScope', 'own');
    // View All alone: the read depth goes, the write depth stays, and comes back on untick.
    const viewAll = withObjectFlag(scoped, 'a', 'viewAllRecords', true);
    expect(JSON.parse(JSON.stringify(viewAll)).objects.a).not.toHaveProperty('readScope');
    expect(viewAll.objects!.a.writeScope).toBe('own');
    expect(withObjectFlag(viewAll, 'a', 'viewAllRecords', false).objects!.a).toMatchObject({ readScope: 'org', writeScope: 'own' });
    // Modify All: both go; unticking it alone brings the write depth back, View All stays on.
    const all = withObjectFlag(scoped, 'a', 'modifyAllRecords', true);
    const saved = JSON.parse(JSON.stringify(all)).objects.a;
    expect(saved).not.toHaveProperty('readScope');
    expect(saved).not.toHaveProperty('writeScope');
    const noModify = withObjectFlag(all, 'a', 'modifyAllRecords', false);
    expect(noModify.objects!.a.writeScope).toBe('own');
    expect(JSON.parse(JSON.stringify(noModify)).objects.a).not.toHaveProperty('readScope');
    const back = withObjectFlag(noModify, 'a', 'viewAllRecords', false);
    expect(back.objects!.a).toMatchObject({ readScope: 'org', writeScope: 'own', viewAllRecords: false, modifyAllRecords: false });
    // Unticking View All under Modify All clears both and restores both; the round trip is not a change.
    const both = withObjectFlag(all, 'a', 'viewAllRecords', false);
    expect(both.objects!.a).toMatchObject({ readScope: 'org', writeScope: 'own' });
    expect(definitionsDiffer(withObjectFlag(viewAll, 'a', 'viewAllRecords', false), { ...scoped, objects: { a: { ...scoped.objects!.a, viewAllRecords: false, modifyAllRecords: false } } })).toBe(false);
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

describe('the anchor guard asks the spec predicate', () => {
  it('全体成员 refuses delete; 访客 refuses edit; a plain read passes', () => {
    const del = withObjectFlag(base(), 'a', 'allowDelete', true);
    expect(anchorGuardOf(del, ['everyone'], [])).toEqual({ anchor: 'everyone', bit: { kind: 'delete_transfer', object: 'a' } });
    const edit = withObjectFlag(base(), 'a', 'allowEdit', true);
    expect(anchorGuardOf(edit, ['everyone'], [])).toBeNull();
    expect(anchorGuardOf(edit, ['guest'], [])?.bit.kind).toBe('guest_edit');
    expect(anchorGuardOf(base(), ['everyone', 'guest'], [])).toBeNull();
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
