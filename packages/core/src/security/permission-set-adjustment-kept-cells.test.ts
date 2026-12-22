// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2] `keepStoredCells` — a save keeps every stored cell the
 * request leaves alone, for every cell kind, and an explicit restore takes
 * out what it names.
 */

import { describe, expect, it } from 'vitest';
import type { PermissionExtensionParsed } from '@objectstack/spec/security';
import { composePermissionSetDefinition } from './permission-set-adjustment.js';
import { derivePermissionSetAdjustment } from './permission-set-adjustment-diff.js';
import { keepStoredCells } from './permission-set-adjustment-kept-cells.js';

const NAME = 'crm_sales_user';
const APP = {
  name: NAME,
  objects: {
    crm_account: { allowRead: true, allowEdit: true, allowExport: false, readScope: 'own' },
    crm_lead: { allowRead: true, allowEdit: false, allowExport: true },
  },
  fields: { 'crm_account.revenue': { readable: false, editable: false } },
  systemPermissions: ['crm_import', 'crm_forecast'],
  tabPermissions: { crm: 'hidden' },
};
const row = (cells: Partial<PermissionExtensionParsed>) => ({ extend: NAME, package: 'com.example.crm', ...cells }) as PermissionExtensionParsed;

/** The set in force under `stored`, edited by `edit`, derived and kept. */
function save(stored: PermissionExtensionParsed, edit: (content: any) => void, app: Record<string, unknown> = APP) {
  const inForce = composePermissionSetDefinition(app, stored);
  if (!inForce.ok) throw new Error(inForce.reason);
  const { objects, fields, systemPermissions, tabPermissions } = structuredClone(inForce.definition) as any;
  const edited = { objects, fields, systemPermissions, tabPermissions };
  edit(edited);
  const derived = derivePermissionSetAdjustment({ name: NAME, app, inForce: inForce.definition, edited });
  if (!derived.ok) throw new Error(derived.refusal.message);
  return keepStoredCells({ app, inForce: inForce.definition, edited, stored, derivation: derived.derivation });
}

/** Every kind of cell, each equal to the app's value. */
const EQUAL = row({
  objects: { crm_account: { allowExport: false, readScope: 'own' } },
  fields: { 'crm_account.revenue': { readable: false }, 'crm_lead.score': { editable: false } },
  systemPermissions: { add: ['crm_import'], remove: ['crm_admin'] },
  tabPermissions: { crm: 'hidden' },
});

describe('a save keeps every stored cell the request leaves alone', () => {
  it('every cell kind equal to the app\'s value stays beside the cell the request changes', () => {
    const out = save(EQUAL, (c) => { c.objects.crm_lead.allowExport = false; });
    expect(out.cells).toEqual({
      ...EQUAL, extend: undefined, package: undefined,
      objects: { ...EQUAL.objects, crm_lead: { allowExport: false } },
    });
    expect(out.widened).toEqual([]);
  });

  it('a stored cell the request changes takes the request\'s value', () => {
    const out = save(EQUAL, (c) => { c.objects.crm_account.allowExport = true; c.systemPermissions = ['crm_forecast', 'crm_admin']; c.tabPermissions.crm = 'visible'; });
    expect(out.cells).toEqual({
      objects: { crm_account: { allowExport: true, readScope: 'own' } },
      fields: EQUAL.fields,
      systemPermissions: { add: ['crm_admin'], remove: ['crm_import'] },
      tabPermissions: { crm: 'visible' },
    });
  });

  it('a differing cell restored to the app\'s value goes; the others stay', () => {
    const stored = row({ objects: { crm_account: { allowExport: false, allowEdit: false }, crm_lead: { allowExport: false } } });
    const out = save(stored, (c) => { c.objects.crm_account.allowEdit = true; });
    expect(out.cells).toEqual({ objects: { crm_account: { allowExport: false }, crm_lead: { allowExport: false } } });
  });

  it('an entry only the customer\'s row carries, left out of the edit, goes; the others stay', () => {
    const stored = row({ ...EQUAL, objects: { ...EQUAL.objects, crm_lead: { allowExport: false } } });
    const out = save(stored, (c) => { delete c.fields['crm_lead.score']; });
    expect(out.cells.fields).toEqual({ 'crm_account.revenue': { readable: false } });
    expect(out.cells.objects).toEqual(stored.objects);
    expect(out.cells.systemPermissions).toEqual(EQUAL.systemPermissions);
  });

  it('content equal to the app\'s set is empty, and the set in force unchanged keeps only the differing cells', () => {
    expect(save(row({ objects: { crm_account: { allowExport: false } } }), () => {}).empty).toBe(true);
    const stored = row({ objects: { crm_account: { allowExport: false }, crm_lead: { allowExport: false } } });
    expect(save(stored, () => {}).cells).toEqual({ objects: { crm_lead: { allowExport: false } } });
  });

  describe('a field the app\'s set does not name reads as the edit says', () => {
    // The app's set grants no read on the object, so the field with no entry
    // is unreadable; the stored entry, which spells `editable` only, reads readable.
    const app = { ...APP, objects: { ...APP.objects, crm_case: { allowRead: false, allowEdit: false } } };
    const KEY = 'crm_case.notes';
    const stored = row({ objects: { crm_account: { allowExport: false } }, fields: { [KEY]: { editable: false } } });

    it('the cell the entry does not spell, changed beside another change, is spelled in the kept entry', () => {
      const out = save(stored, (c) => { c.fields[KEY] = { readable: false, editable: false }; c.objects.crm_lead.allowExport = false; }, app);
      expect(out.cells).toEqual({
        objects: { crm_account: { allowExport: false }, crm_lead: { allowExport: false } },
        fields: { [KEY]: { readable: false, editable: false } },
      });
      expect((out.composed.fields as any)[KEY]).toMatchObject({ readable: false, editable: false });
      expect(out.widened).toEqual([]);
    });

    it('changed alone beside a stored differing cell, it is a change: the kept entry spells it and every stored cell stays', () => {
      const withDiffering = row({ ...stored, objects: { ...stored.objects, crm_lead: { allowExport: false } } });
      const out = save(withDiffering, (c) => { c.fields[KEY] = { readable: false, editable: false }; }, app);
      expect(out.cells).toEqual({ objects: withDiffering.objects, fields: { [KEY]: { readable: false, editable: false } } });
      expect((out.composed.fields as any)[KEY]).toMatchObject({ readable: false, editable: false });
    });

    it('changed alone so the content equals the app\'s set, the request restores all', () => {
      expect(save(stored, (c) => { c.fields[KEY] = { readable: false, editable: false }; }, app).empty).toBe(true);
    });

    it('left alone beside another change, the entry keeps its stored cell and still reads readable', () => {
      const out = save(stored, (c) => { c.objects.crm_lead.allowExport = false; }, app);
      expect(out.cells.fields?.[KEY]).toMatchObject({ editable: false });
      expect((out.composed.fields as any)[KEY]).toMatchObject({ editable: false });
      expect((out.composed.fields as any)[KEY].readable).not.toBe(false);
    });

    it('the set in force unchanged is the clean-up request, also where the entry reads otherwise than the app\'s set', () => {
      expect(save(stored, () => {}, app).cells).toEqual({ fields: { [KEY]: { readable: true } } });
    });

    it('a cell the object now gives, confirmed in the edit beside another change, is not taken by the kept entry', () => {
      const now = { ...APP, objects: { ...APP.objects, crm_case: { allowRead: true, allowEdit: true } } };
      const out = save(row({ ...stored, fields: { [KEY]: { readable: true } } }), (c) => {
        c.fields[KEY] = { readable: true, editable: true }; c.objects.crm_lead.allowExport = false;
      }, now);
      expect(out.cells.fields).toEqual({ [KEY]: { readable: true, editable: true } });
      expect(out.widened).toEqual([{ kind: 'field', target: KEY, cell: 'editable', from: false, to: true }]);
    });
  });

  it('an entry closed over the app\'s \'*\' entry stays through another change and the clean-up; left out, it goes and widens', () => {
    const app = { ...APP, objects: { ...APP.objects, '*': { allowRead: true, allowCreate: true } } };
    const stored = row({ objects: { crm_case: { allowCreate: false }, crm_lead: { allowExport: false }, crm_account: { allowExport: false } } });
    const beside = save(stored, (c) => { c.objects.crm_account.allowEdit = false; }, app);
    const closed = { allowRead: false, allowCreate: false };
    expect(beside.cells.objects).toEqual({ ...stored.objects, crm_case: closed, crm_account: { allowEdit: false, allowExport: false } });
    expect(beside.widened).toEqual([]);
    const cleaned = save(stored, () => {}, app);
    expect(cleaned.cells).toEqual({ objects: { crm_case: closed, crm_lead: { allowExport: false } } });
    expect(cleaned.widened).toEqual([]);
    const left = save(stored, (c) => { delete c.objects.crm_case; }, app);
    expect(left.cells.objects).toEqual({ crm_lead: { allowExport: false }, crm_account: { allowExport: false } });
    expect(left.widened.map((w) => [w.target, w.cell])).toEqual([['crm_case', 'allowRead'], ['crm_case', 'allowCreate']]);
  });

  it('an entry closed over the \'*\' entry is a change: the other stored cells stay', () => {
    const app = { ...APP, objects: { ...APP.objects, '*': { allowRead: true } } };
    const stored = row({ objects: { crm_account: { allowExport: false } } });
    const out = save(stored, (c) => { c.objects.crm_case = {}; }, app);
    expect(out.cells).toEqual({ objects: { crm_case: { allowRead: false }, crm_account: { allowExport: false } } });
  });
});
