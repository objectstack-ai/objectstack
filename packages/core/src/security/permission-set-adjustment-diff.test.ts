// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] `derivePermissionSetAdjustment` — an edited whole set,
 * compared with the app's own, gives the row's cells: every cell kind, the
 * feature-permission list normalised to `add` / `remove`, a cell equal to the
 * app's dropped, widening judged against the set in force, and the refusals
 * that are the request's fault.
 */

import { describe, expect, it } from 'vitest';
import { objectPermissionGrants, type EffectiveObjectPermission } from '@objectstack/spec/security';
import { derivePermissionSetAdjustment, fieldValuesIn, objectEntryIn, objectEntryValues } from './permission-set-adjustment-diff.js';
import { fieldPermissionVote } from './effective-object-permissions.js';

/** `crm_sales_user` as `examples/app-crm` ships it, trimmed to what the cases read. */
const APP = {
  name: 'crm_sales_user',
  label: 'CRM Sales User',
  objects: {
    crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
    crm_lead: { allowRead: true, readScope: 'unit' },
  },
  fields: { 'crm_account.annual_revenue': { readable: true, editable: false } },
  systemPermissions: ['crm_forecast', 'crm_import'],
  tabPermissions: { crm: 'visible' },
};

/** The app's adjustable content, as the editor would send it back unchanged. */
const asEdited = () => JSON.parse(JSON.stringify({
  objects: APP.objects, fields: APP.fields, systemPermissions: APP.systemPermissions, tabPermissions: APP.tabPermissions,
}));

const derive = (edited: any, inForce: any = APP) => derivePermissionSetAdjustment({ name: APP.name, app: APP, inForce, edited });

describe('the cells that differ from the app\'s set are the row', () => {
  it('content equal to the app\'s set is empty: no row, the app\'s set composed', () => {
    const out = derive(asEdited());
    expect(out.ok && out.derivation).toMatchObject({ empty: true, cells: {}, widened: [] });
  });

  it('S15: the account export unticked is the one cell stored, and narrows nothing', () => {
    const edited = asEdited();
    edited.objects.crm_account.allowExport = false;
    const out = derive(edited);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.derivation.cells).toEqual({ objects: { crm_account: { allowExport: false } } });
    expect(out.derivation.widened).toEqual([]);
    expect((out.derivation.composed.objects as any).crm_account).toMatchObject({ allowRead: true, allowExport: false });
  });

  it('a cell left out of an entry is the permission set\'s default, so leaving out a ticked bit unticks it', () => {
    const edited = asEdited();
    edited.objects.crm_account = { allowRead: true, allowCreate: true, allowEdit: true };
    const out = derive(edited);
    expect(out.ok && out.derivation.cells).toEqual({ objects: { crm_account: { allowExport: false } } });
  });

  it('a default the app leaves unset is equal to its explicit spelling (allowDelete: false vs absent)', () => {
    const edited = asEdited();
    edited.objects.crm_lead = { allowRead: true, allowDelete: false, allowExport: false, readScope: 'unit' };
    expect(derive(edited)).toMatchObject({ ok: true, derivation: { empty: true } });
  });

  it('every cell kind: a scope, a field cell, a tab, and a new object', () => {
    const edited = asEdited();
    edited.objects.crm_lead.readScope = 'org';
    edited.objects.crm_case = { allowRead: true };
    edited.fields['crm_account.annual_revenue'] = { readable: false, editable: false };
    edited.tabPermissions.crm = 'hidden';
    const out = derive(edited);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.derivation.cells).toEqual({
      objects: { crm_lead: { readScope: 'org' }, crm_case: { allowRead: true } },
      fields: { 'crm_account.annual_revenue': { readable: false } },
      tabPermissions: { crm: 'hidden' },
    });
    expect(out.derivation.widened).toEqual([
      { kind: 'object', target: 'crm_lead', cell: 'readScope', from: 'unit', to: 'org' },
      { kind: 'object', target: 'crm_case', cell: 'allowRead', from: false, to: true },
    ]);
  });

  it('an object bit or a system function is stored only as the opposite of the app\'s value (Setup\'s change log reads the value before from this)', () => {
    // Every bit and function of the app's set turned the other way, one edit each.
    const stored: unknown[] = [];
    for (const [object, entry] of Object.entries(APP.objects)) {
      for (const cell of ['allowCreate', 'allowDelete', 'allowExport', 'allowTransfer'] as const) {
        const appValue = (entry as Record<string, unknown>)[cell] === true;
        const same = asEdited();
        same.objects[object][cell] = appValue;
        expect(derive(same)).toMatchObject({ ok: true, derivation: { empty: true, cells: {} } });
        const edited = asEdited();
        edited.objects[object][cell] = !appValue;
        const out = derive(edited);
        expect(out.ok && out.derivation.cells).toEqual({ objects: { [object]: { [cell]: !appValue } } });
        stored.push(cell);
      }
    }
    expect(stored).toHaveLength(8);
    const functions = asEdited();
    functions.systemPermissions = ['crm_forecast', 'crm_export'];
    const out = derive(functions);
    expect(out.ok && out.derivation.cells).toEqual({ systemPermissions: { add: ['crm_export'], remove: ['crm_import'] } });
  });

  it('systemPermissions: the edited list normalises to add and remove; order and repeats are no difference', () => {
    const edited = asEdited();
    edited.systemPermissions = ['crm_import', 'crm_import', 'crm_reports'];
    const out = derive(edited);
    expect(out.ok && out.derivation.cells).toEqual({ systemPermissions: { add: ['crm_reports'], remove: ['crm_forecast'] } });
    expect(out.ok && out.derivation.widened).toEqual([{ kind: 'systemPermission', target: 'crm_reports', from: false, to: true }]);
    const reordered = asEdited();
    reordered.systemPermissions = ['crm_import', 'crm_forecast'];
    expect(derive(reordered)).toMatchObject({ ok: true, derivation: { empty: true } });
  });

  it('a field the app does not name, on an object it lets its holders edit: readable and editable is no difference; hidden is one', () => {
    const edited = asEdited();
    edited.fields['crm_account.owner_notes'] = { readable: true, editable: true };
    expect(derive(edited)).toMatchObject({ ok: true, derivation: { empty: true, widened: [] } });
    edited.fields['crm_account.owner_notes'] = { readable: false };
    const out = derive(edited);
    expect(out.ok && out.derivation.cells).toEqual({ fields: { 'crm_account.owner_notes': { readable: false, editable: false } } });
  });
});

describe('widening is judged against the set in force, not the app\'s', () => {
  it('S20: restoring the app\'s export after the customer took it away is a widening, and stores nothing', () => {
    const inForce = { ...APP, objects: { ...APP.objects, crm_account: { ...APP.objects.crm_account, allowExport: false } } };
    const out = derive(asEdited(), inForce);
    expect(out.ok && out.derivation).toMatchObject({
      empty: true,
      widened: [{ kind: 'object', target: 'crm_account', cell: 'allowExport', from: false, to: true }],
    });
  });

  it('a widening the customer already holds is not asked again', () => {
    const inForce = { ...APP, objects: { ...APP.objects, crm_case: { allowRead: true } } };
    const edited = asEdited();
    edited.objects.crm_case = { allowRead: true };
    edited.objects.crm_account.allowExport = false;
    const out = derive(edited, inForce);
    expect(out.ok && out.derivation.widened).toEqual([]);
    expect(out.ok && out.derivation.cells).toEqual({
      objects: { crm_account: { allowExport: false }, crm_case: { allowRead: true } },
    });
  });
});

describe('what the edit leaves out of the set in force is judged too', () => {
  /** The pair's row hides a field the app names nothing about (S16). */
  const budgetHidden = () => ({ ...APP, fields: { ...APP.fields, 'crm_account.budget': { readable: false } } });

  it('restore all over a customer-hidden field: the row empties, and the field showing again is a widening', () => {
    const out = derive(asEdited(), budgetHidden());
    expect(out.ok && out.derivation.empty).toBe(true);
    expect(out.ok && out.derivation.widened).toEqual([
      { kind: 'field', target: 'crm_account.budget', cell: 'readable', from: false, to: undefined },
      { kind: 'field', target: 'crm_account.budget', cell: 'editable', from: false, to: undefined },
    ]);
  });

  it('restore one: the hidden field left out beside a kept narrowing lists only the field', () => {
    const inForce = { ...budgetHidden(), objects: { ...APP.objects, crm_account: { ...APP.objects.crm_account, allowExport: false } } };
    const edited = asEdited();
    edited.objects.crm_account.allowExport = false;
    const out = derive(edited, inForce);
    expect(out.ok && out.derivation.cells).toEqual({ objects: { crm_account: { allowExport: false } } });
    expect(out.ok && out.derivation.widened.map((c) => `${c.target}.${c.cell}`)).toEqual(['crm_account.budget.readable', 'crm_account.budget.editable']);
  });

  it('a field the customer made editable, left out, widens nothing (control)', () => {
    const inForce = { ...APP, fields: { ...APP.fields, 'crm_account.notes': { readable: true, editable: true } } };
    expect(derive(asEdited(), inForce)).toMatchObject({ ok: true, derivation: { empty: true, widened: [] } });
  });

  it('a customer-added object entry left out falls back to the set\'s \'*\' entry, and what that gives more is a widening', () => {
    const app = { name: 'crm_ops', objects: { '*': { allowRead: true, allowEdit: true } } };
    const inForce = { ...app, objects: { ...app.objects, crm_lead: { allowRead: true } } };
    const out = derivePermissionSetAdjustment({ name: app.name, app, inForce, edited: { objects: { '*': { allowRead: true, allowEdit: true } } } });
    expect(out.ok && out.derivation).toMatchObject({
      empty: true,
      widened: [{ kind: 'object', target: 'crm_lead', cell: 'allowEdit', from: false, to: true }],
    });
    // Without a `'*'` entry the object is granted nothing afterwards: no widening.
    const added = { ...APP, objects: { ...APP.objects, crm_case: { allowRead: true } } };
    expect(derive(asEdited(), added)).toMatchObject({ ok: true, derivation: { empty: true, widened: [] } });
  });

  it('a customer-added entry sent as it is in force stays; left out, what the set gives without it is a widening', () => {
    const app = { ...APP, objects: { ...APP.objects, '*': { allowRead: true, allowCreate: true } } };
    const inForce = {
      ...app,
      objects: { ...app.objects, crm_case: { allowCreate: false }, crm_lead: { allowRead: true, allowEdit: true, readScope: 'unit' } },
      fields: { ...APP.fields, 'crm_lead.score': { editable: false } },
    };
    const { name: _n, label: _l, ...edited } = JSON.parse(JSON.stringify(inForce));
    const same = derivePermissionSetAdjustment({ name: APP.name, app, inForce, edited });
    expect(same.ok && same.derivation).toMatchObject({
      cells: { objects: { crm_case: { allowRead: false, allowCreate: false }, crm_lead: { allowEdit: true } }, fields: { 'crm_lead.score': { editable: false } } },
      widened: [],
    });
    delete edited.objects.crm_case;
    const without = derivePermissionSetAdjustment({ name: APP.name, app, inForce, edited });
    expect(without.ok && without.derivation.widened).toEqual([
      { kind: 'object', target: 'crm_case', cell: 'allowRead', from: false, to: true },
      { kind: 'object', target: 'crm_case', cell: 'allowCreate', from: false, to: true },
    ]);
  });

  it('a record scope: taken off widens, `unit` set where none was widens, `own` set where none was does not', () => {
    const scoped = { ...APP, objects: { ...APP.objects, crm_account: { ...APP.objects.crm_account, readScope: 'own' } } };
    expect(derive(asEdited(), scoped)).toMatchObject({
      ok: true,
      derivation: { empty: true, widened: [{ kind: 'object', target: 'crm_account', cell: 'readScope', from: 'own', to: undefined }] },
    });
    const own = asEdited();
    own.objects.crm_account.readScope = 'own';
    expect(derive(own)).toMatchObject({ ok: true, derivation: { cells: { objects: { crm_account: { readScope: 'own' } } }, widened: [] } });
    const unit = asEdited();
    unit.objects.crm_account.readScope = 'unit';
    expect(derive(unit)).toMatchObject({
      ok: true, derivation: { widened: [{ kind: 'object', target: 'crm_account', cell: 'readScope', from: undefined, to: 'unit' }] },
    });
  });

  it('`company` and a unit scope each reach what the other does not, so a change between them widens', () => {
    const widened = (from: string, to: string) => {
      const app = { ...APP, objects: { ...APP.objects, crm_account: { ...APP.objects.crm_account, readScope: from } } };
      const edited = asEdited();
      edited.objects.crm_account.readScope = to;
      const out = derivePermissionSetAdjustment({ name: APP.name, app, inForce: app, edited });
      return out.ok && out.derivation.widened.length > 0;
    };
    expect([widened('unit_and_below', 'company'), widened('company', 'unit'), widened('company', 'org')]).toEqual([true, true, true]);
    expect([widened('org', 'company'), widened('company', 'own')]).toEqual([false, false]);
  });

  it('a customer-added tab left out widens only while it hides the app', () => {
    const hidden = { ...APP, tabPermissions: { ...APP.tabPermissions, crm_admin: 'hidden' } };
    expect(derive(asEdited(), hidden)).toMatchObject({
      ok: true, derivation: { empty: true, widened: [{ kind: 'tab', target: 'crm_admin', from: 'hidden', to: undefined }] },
    });
    const landing = { ...APP, tabPermissions: { ...APP.tabPermissions, crm_admin: 'default_on' } };
    expect(derive(asEdited(), landing)).toMatchObject({ ok: true, derivation: { empty: true, widened: [] } });
  });
});

describe('refused, with the reason', () => {
  it('a \'*\' entry the app\'s set does not carry is refused; one the app ships is adjusted', () => {
    const edited = asEdited();
    edited.objects['*'] = { allowRead: true };
    const out = derive(edited);
    expect(out).toMatchObject({ ok: false, refusal: { reason: 'platform_object', path: 'objects.*' } });
    expect(!out.ok && out.refusal.message).toContain('platform objects included');
    const app = { name: 'crm_ops', objects: { '*': { allowRead: true, allowEdit: true } } };
    const adjusted = derivePermissionSetAdjustment({ name: app.name, app, inForce: app, edited: { objects: { '*': { allowRead: true } } } });
    expect(adjusted.ok && adjusted.derivation.cells).toEqual({ objects: { '*': { allowEdit: false } } });
  });

  it('read unticked while edit stays ticked: "untick edit as well"', () => {
    const edited = asEdited();
    edited.objects.crm_account.allowRead = false;
    const out = derive(edited);
    expect(out).toMatchObject({ ok: false, refusal: { reason: 'shape', path: 'objects.crm_account.allowRead' } });
    expect(!out.ok && out.refusal.message).toContain('untick edit as well');
  });

  it('read and edit unticked together compose clean (control)', () => {
    const edited = asEdited();
    Object.assign(edited.objects.crm_account, { allowRead: false, allowEdit: false });
    expect(derive(edited).ok).toBe(true);
  });

  it('a platform object entry the app\'s set does not carry is refused; one the app ships is adjusted', () => {
    const edited = asEdited();
    edited.objects.sys_user = { allowRead: true };
    expect(derive(edited)).toMatchObject({ ok: false, refusal: { reason: 'platform_object', path: 'objects.sys_user' } });
    const delegate = { name: 'ops_delegate', objects: { sys_user_position: { allowRead: true, allowEdit: true } } };
    const out = derivePermissionSetAdjustment({
      name: delegate.name, app: delegate, inForce: delegate,
      edited: { objects: { sys_user_position: { allowRead: true, allowEdit: false } } },
    });
    expect(out.ok && out.derivation.cells).toEqual({ objects: { sys_user_position: { allowEdit: false } } });
  });

  it('a field key without its object, an unknown cell, and an entry the app carries left out', () => {
    const badKey = asEdited();
    badKey.fields.annual_revenue = { readable: false };
    expect(derive(badKey)).toMatchObject({ ok: false, refusal: { reason: 'field_key' } });
    const unknownCell = asEdited();
    unknownCell.objects.crm_account.allowPurge = true;
    expect(derive(unknownCell)).toMatchObject({ ok: false, refusal: { reason: 'unknown_cell', path: 'objects.crm_account.allowPurge' } });
    const leftOut = asEdited();
    delete leftOut.objects.crm_lead;
    expect(derive(leftOut)).toMatchObject({ ok: false, refusal: { reason: 'left_out', path: 'objects.crm_lead' } });
    const scopeOff = asEdited();
    delete scopeOff.objects.crm_lead.readScope;
    expect(derive(scopeOff)).toMatchObject({ ok: false, refusal: { reason: 'left_out', path: 'objects.crm_lead.readScope' } });
  });
});

describe('a field the set does not name follows its object, as authorization reads it', () => {
  /**
   * One app set, four fields: two it names (one editable, one read-only), and
   * two it does not name — one on an object it lets its holders edit, one on
   * an object it only lets them read.
   */
  const FOUR = {
    name: 'crm_four',
    objects: {
      crm_account: { allowRead: true, allowEdit: true },
      crm_lead: { allowRead: true },
    },
    fields: {
      'crm_account.named_editable': { readable: true, editable: true },
      'crm_account.named_read_only': { readable: true, editable: false },
    },
  };
  const edit = (key: string, cells: { readable: boolean; editable: boolean }) => {
    const edited = JSON.parse(JSON.stringify({ objects: FOUR.objects, fields: FOUR.fields }));
    edited.fields[key] = cells;
    return derivePermissionSetAdjustment({ name: FOUR.name, app: FOUR, inForce: FOUR, edited });
  };
  /**
   * May a holder of `set` alone edit field `key`? Authorization's own two
   * halves: the object gate (`objectPermissionGrants` over the set's entry)
   * and the field merge's vote (`fieldPermissionVote`), where a field no entry
   * names casts no vote and so restricts nothing.
   */
  const holderEdits = (set: any, key: string): boolean => {
    const object = key.slice(0, key.indexOf('.'));
    const entry = (set.objects?.[object] ?? set.objects?.['*']) as EffectiveObjectPermission | undefined;
    if (!objectPermissionGrants(entry, 'allowEdit')) return false;
    const row = set.fields?.[key];
    return row === undefined ? true : fieldPermissionVote(row, 'matched')?.editable === true;
  };
  /**
   * The set's edit cell for field `key`, read as authorization reads it: the
   * entry's vote when the set names the field, otherwise the object's edit
   * grant (a field no entry names follows its object).
   */
  const editCell = (set: any, key: string): boolean => {
    const row = set.fields?.[key];
    if (row !== undefined) return fieldPermissionVote(row, 'matched')?.editable === true;
    const object = key.slice(0, key.indexOf('.'));
    return objectPermissionGrants((set.objects?.[object] ?? set.objects?.['*']) as EffectiveObjectPermission | undefined, 'allowEdit');
  };
  const READ_ONLY = { readable: true, editable: false };
  const EDITABLE = { readable: true, editable: true };

  // A widened cell: `editable` from false; `readable` of a first entry for an
  // undeclared field, from absent (no such cell).
  const widenedCell = (key: string, cell: 'readable' | 'editable') =>
    ({ kind: 'field', target: key, cell, from: cell === 'editable' ? false : undefined, to: true });

  const cases: Array<[string, string, 'ro' | 'ed', Record<string, unknown> | undefined, Array<'readable' | 'editable'>]> = [
    // [case, field, request, stored cells (undefined: no row), widened cells]
    ['named editable, made read-only', 'crm_account.named_editable', 'ro', { editable: false }, []],
    ['named editable, kept editable', 'crm_account.named_editable', 'ed', undefined, []],
    ['named read-only, kept read-only', 'crm_account.named_read_only', 'ro', undefined, []],
    ['named read-only, made editable', 'crm_account.named_read_only', 'ed', { editable: true }, ['editable']],
    ['unnamed on an editable object, made read-only', 'crm_account.unnamed', 'ro', { editable: false }, ['readable']],
    ['unnamed on an editable object, sent editable', 'crm_account.unnamed', 'ed', undefined, []],
    ['unnamed on a read-only object, sent read-only', 'crm_lead.unnamed', 'ro', undefined, []],
    ['unnamed on a read-only object, made editable', 'crm_lead.unnamed', 'ed', { editable: true }, ['readable', 'editable']],
  ];

  it.each(cases)('%s', (_label, key, request, stored, widens) => {
    const out = edit(key, request === 'ro' ? READ_ONLY : EDITABLE);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const { cells, empty, composed, widened } = out.derivation;
    expect(cells.fields?.[key]).toEqual(stored);
    expect(empty).toBe(stored === undefined);
    expect(widened).toEqual(widens.map((cell) => widenedCell(key, cell)));
    // After the save the set reads the field's edit cell as the request asked.
    expect(editCell(composed, key)).toBe(request === 'ed');
    // A request is a difference exactly when the app's set reads the cell otherwise.
    expect(empty).toBe(editCell(FOUR, key) === (request === 'ed'));
    // A read-only request leaves no holder of the set able to edit the field.
    if (request === 'ro') expect(holderEdits(composed, key)).toBe(false);
  });

  it('an unnamed field reached through the \'*\' entry follows it', () => {
    const app = { name: 'crm_ops', objects: { '*': { allowRead: true, allowEdit: true } } };
    const out = derivePermissionSetAdjustment({
      name: app.name, app, inForce: app,
      edited: { objects: app.objects, fields: { 'crm_case.subject': READ_ONLY } },
    });
    expect(out.ok && out.derivation.cells).toEqual({ fields: { 'crm_case.subject': { editable: false } } });
    expect(out.ok && holderEdits(out.derivation.composed, 'crm_case.subject')).toBe(false);
  });

  it('modifyAllRecords lets holders edit the object, so its unnamed field made read-only is stored', () => {
    const app = { name: 'crm_admin', objects: { crm_account: { allowRead: true, modifyAllRecords: true } } };
    const out = derivePermissionSetAdjustment({
      name: app.name, app, inForce: app,
      edited: { objects: app.objects, fields: { 'crm_account.notes': READ_ONLY } },
    });
    expect(out.ok && out.derivation.cells).toEqual({ fields: { 'crm_account.notes': { editable: false } } });
  });

  it('on an object the set grants no read, an unnamed field sent hidden is no difference; sent readable it is one, and widens', () => {
    const hidden = edit('crm_case.unnamed', { readable: false, editable: false });
    expect(hidden).toMatchObject({ ok: true, derivation: { empty: true, widened: [] } });
    const shown = edit('crm_case.unnamed', READ_ONLY);
    expect(shown.ok && shown.derivation.cells).toEqual({ fields: { 'crm_case.unnamed': { readable: true } } });
    expect(shown.ok && shown.derivation.widened).toEqual([{ kind: 'field', target: 'crm_case.unnamed', cell: 'readable', from: false, to: true }]);
  });

  it('widening reads the set in force: an unnamed field sent editable where the customer made the object editable widens no edit cell', () => {
    const inForce = { ...FOUR, objects: { ...FOUR.objects, crm_lead: { allowRead: true, allowEdit: true } } };
    const edited = JSON.parse(JSON.stringify({ objects: inForce.objects, fields: FOUR.fields }));
    edited.fields['crm_lead.unnamed'] = EDITABLE;
    const out = derivePermissionSetAdjustment({ name: FOUR.name, app: FOUR, inForce, edited });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // The app's set does not let its holders edit the lead, so the field's edit grant is the customer's and is stored.
    expect(out.derivation.cells.fields).toEqual({ 'crm_lead.unnamed': { editable: true } });
    // No edit cell widens; the stored entry is a first entry for an undeclared field that votes read.
    expect(out.derivation.widened).toEqual([widenedCell('crm_lead.unnamed', 'readable')]);
  });

  it('save, save again, restore: stored, unchanged, and the lock lifted again is a widening', () => {
    const saved = edit('crm_account.unnamed', READ_ONLY);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const inForce = saved.derivation.composed;
    const again = derivePermissionSetAdjustment({
      name: FOUR.name, app: FOUR, inForce,
      edited: { objects: FOUR.objects, fields: { ...FOUR.fields, 'crm_account.unnamed': READ_ONLY } } as any,
    });
    expect(again.ok && again.derivation).toMatchObject({ cells: saved.derivation.cells, widened: [] });
    const restored = derivePermissionSetAdjustment({
      name: FOUR.name, app: FOUR, inForce, edited: { objects: FOUR.objects, fields: FOUR.fields } as any,
    });
    expect(restored.ok && restored.derivation).toMatchObject({
      empty: true,
      widened: [{ kind: 'field', target: 'crm_account.unnamed', cell: 'editable', from: false, to: undefined }],
    });
    expect(restored.ok && holderEdits(restored.derivation.composed, 'crm_account.unnamed')).toBe(true);
  });
});

describe('a cell the edit closes is stored when the set would otherwise give it', () => {
  const app = { name: 'crm_ops', objects: { '*': { allowRead: true, allowCreate: true }, crm_account: { allowRead: true } } };
  const run = (objects: any, fields?: any, inForce: any = app) =>
    derivePermissionSetAdjustment({ name: app.name, app, inForce, edited: { objects: { ...app.objects, ...objects }, ...(fields ? { fields } : {}) } });

  it('an added object entry spells false what the \'*\' entry gives, and asks nothing', () => {
    const closed = run({ crm_case: {} });
    expect(closed.ok && closed.derivation).toMatchObject({
      empty: false, widened: [], composed: { objects: { crm_case: { allowRead: false, allowCreate: false } } },
    });
    expect(closed.ok && closed.derivation.cells).toEqual({ objects: { crm_case: { allowRead: false, allowCreate: false } } });
    const readOnly = run({ crm_case: { allowRead: true } });
    expect(readOnly.ok && readOnly.derivation.cells).toEqual({ objects: { crm_case: { allowRead: true, allowCreate: false } } });
    // The '*' entry may be withheld from a private object, so a bit the entry gives is still confirmed.
    expect(readOnly.ok && readOnly.derivation.widened).toEqual([{ kind: 'object', target: 'crm_case', cell: 'allowRead', from: false, to: true }]);
    // Sent again as in force, the row is the same.
    const again = closed.ok ? run({ crm_case: {} }, undefined, closed.derivation.composed) : closed;
    expect(again.ok && closed.ok && again.derivation).toMatchObject({ cells: closed.ok ? closed.derivation.cells : {}, widened: [] });
  });

  it('nothing is stored where the \'*\' entry gives nothing', () => {
    const out = derivePermissionSetAdjustment({
      name: app.name, app, inForce: app, edited: { objects: { ...app.objects, '*': {}, crm_case: {} } },
    });
    expect(out.ok && out.derivation.cells).toEqual({ objects: { '*': { allowRead: false, allowCreate: false } } });
  });

  it('a platform object entry the edit adds closed is refused, not dropped', () => {
    expect(run({ sys_user: {} })).toMatchObject({ ok: false, refusal: { reason: 'platform_object' } });
  });

  it('an unnamed field closed beside its object opened in the same edit is stored', () => {
    const out = run({ crm_account: { allowRead: true, allowEdit: true } }, { 'crm_account.notes': { readable: true, editable: false } });
    expect(out.ok && out.derivation.cells).toEqual({
      objects: { crm_account: { allowEdit: true } }, fields: { 'crm_account.notes': { editable: false } },
    });
    expect(out.ok && out.derivation.widened.filter((w) => w.cell === 'editable')).toEqual([]);
  });

  it('a stored entry of an unnamed field reads both cells as the edit says', () => {
    // The app's set gives no read on the lead; the customer opens it, and hides the field.
    const closedLead = { ...app, objects: { crm_lead: { allowRead: false } } };
    const out = derivePermissionSetAdjustment({
      name: app.name, app: closedLead, inForce: closedLead,
      edited: { objects: { crm_lead: { allowRead: true, allowEdit: true } }, fields: { 'crm_lead.notes': { readable: false, editable: false } } },
    });
    expect(out.ok && out.derivation.cells.fields).toEqual({ 'crm_lead.notes': { readable: false, editable: false } });
    expect(out.ok && out.derivation.widened.filter((w) => w.kind === 'field')).toEqual([]);
  });
});

describe('the row comes from the app\'s set and the edit alone, and composed back it reads as the edit', () => {
  const APPS: Record<string, any> = {
    plain: { name: 'crm_ops', objects: { crm_account: { allowRead: true, allowEdit: true, readScope: 'unit' }, crm_lead: { allowRead: true } }, fields: { 'crm_account.revenue': { readable: false } } },
    wildcard: { name: 'crm_ops', objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true }, crm_lead: { allowRead: true } } },
    superuser: { name: 'crm_ops', objects: { '*': { allowRead: true, viewAllRecords: true, modifyAllRecords: true } } },
    unread: { name: 'crm_ops', objects: { crm_lead: {} }, systemPermissions: ['crm_import'], tabPermissions: { crm: 'visible' } },
  };
  const ENTRIES = [undefined, {}, { allowRead: true }, { allowRead: true, allowEdit: true }, { allowRead: true, allowCreate: true, readScope: 'own' }];
  const FIELDS = [undefined, ...[true, false].flatMap((readable) => [true, false].map((editable) => ({ readable, editable })))];
  const WILDCARDS = [undefined, {}, { allowRead: true }];
  const cases = Object.entries(APPS).flatMap(([label, app]) => ENTRIES.flatMap((lead) => ENTRIES.flatMap((added) => FIELDS.flatMap((field) =>
    WILDCARDS.filter((w) => w === undefined || app.objects['*']).map((wildcard) => {
      const edited = JSON.parse(JSON.stringify({ objects: app.objects, fields: app.fields ?? {}, systemPermissions: app.systemPermissions ?? [], tabPermissions: app.tabPermissions ?? {} }));
      if (lead && edited.objects.crm_lead) edited.objects.crm_lead = lead;
      if (added) edited.objects.crm_case = added;
      if (field) { edited.fields['crm_lead.notes'] = field; edited.fields['crm_case.notes'] = field; }
      if (wildcard) edited.objects['*'] = wildcard;
      return { label, app, edited };
    })))));

  /** What the set answers for every object and field the edit names, as the derivation reads it. */
  const reading = (set: any, edited: any) => ({
    objects: Object.keys(edited.objects).map((o) => {
      const entry = objectEntryIn(set.objects ?? {}, o) ?? objectEntryValues(undefined);
      // With no bit there is nothing for a scope to bound.
      return [o, Object.entries(entry).filter(([cell, v]) => v === true || (/Scope$/.test(cell) && Object.values(entry).includes(true)))];
    }),
    fields: Object.keys(edited.fields).map((f) => [f, fieldValuesIn({ fields: set.fields ?? {}, objects: set.objects ?? {} }, f)]),
    systemPermissions: [...(set.systemPermissions ?? [])].sort(),
    tabPermissions: set.tabPermissions ?? {},
  });

  it(`holds for a table of ${cases.length} sets and edits`, () => {
    for (const { label, app, edited } of cases) {
      const at = `${label} ${JSON.stringify(edited)}`;
      const first = derivePermissionSetAdjustment({ name: app.name, app, inForce: app, edited });
      if (!first.ok) throw new Error(`${at}: ${first.refusal.message}`);
      expect(reading(first.derivation.composed, edited), at).toEqual(reading(edited, edited));
      const again = derivePermissionSetAdjustment({ name: app.name, app, inForce: first.derivation.composed, edited });
      expect(again.ok && again.derivation.cells, at).toEqual(first.derivation.cells);
      expect(again.ok && again.derivation.widened, at).toEqual([]);
    }
  });
});

describe('a first entry for an undeclared field that votes read is a readable widening and needs confirmation', () => {
  /** Two objects the set lets its holders edit; one declared field. */
  const SET = {
    name: 'crm_first',
    objects: {
      crm_account: { allowRead: true, allowEdit: true },
      crm_lead: { allowRead: true, allowEdit: true },
    },
    fields: { 'crm_account.declared': { readable: true, editable: true } },
  };
  const F = 'crm_lead.undeclared';
  const editOf = (cells: Record<string, unknown>) =>
    ({ objects: SET.objects, fields: { ...SET.fields, [F]: cells } }) as any;
  const derive = (cells: Record<string, unknown>, inForce: Record<string, unknown> = SET) =>
    derivePermissionSetAdjustment({ name: SET.name, app: SET, inForce, edited: editOf(cells) });

  it('first entry for an undeclared field asks to confirm: stored as { editable: false }, it widens readable', () => {
    const out = derive({ readable: true, editable: false });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.derivation.cells).toEqual({ fields: { [F]: { editable: false } } });
    expect(out.derivation.widened).toEqual([{ kind: 'field', target: F, cell: 'readable', from: undefined, to: true }]);
  });

  it('a first entry that spells readable: false votes no read and widens nothing', () => {
    const out = derive({ readable: false, editable: false });
    expect(out.ok && out.derivation.cells).toEqual({ fields: { [F]: { readable: false, editable: false } } });
    expect(out.ok && out.derivation.widened).toEqual([]);
  });

  it('an entry the set in force already carries is no first entry', () => {
    const first = derive({ readable: true, editable: false });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const again = derive({ readable: true, editable: false }, first.derivation.composed);
    expect(again.ok && again.derivation).toMatchObject({ cells: first.derivation.cells, widened: [] });
  });

  it('a field the app\'s set declares is no first entry', () => {
    const out = derivePermissionSetAdjustment({
      name: SET.name, app: SET, inForce: SET,
      edited: { objects: SET.objects, fields: { 'crm_account.declared': { readable: true, editable: false } } } as any,
    });
    expect(out.ok && out.derivation.cells).toEqual({ fields: { 'crm_account.declared': { editable: false } } });
    expect(out.ok && out.derivation.widened).toEqual([]);
  });

  it('nothing stored, nothing widened: an undeclared field sent as its object reads it', () => {
    const out = derive({ readable: true, editable: true });
    expect(out).toMatchObject({ ok: true, derivation: { empty: true, widened: [] } });
  });
});
