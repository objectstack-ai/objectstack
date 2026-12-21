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
function save(stored: PermissionExtensionParsed, edit: (content: any) => void) {
  const inForce = composePermissionSetDefinition(APP, stored);
  if (!inForce.ok) throw new Error(inForce.reason);
  const { objects, fields, systemPermissions, tabPermissions } = structuredClone(inForce.definition) as any;
  const edited = { objects, fields, systemPermissions, tabPermissions };
  edit(edited);
  const derived = derivePermissionSetAdjustment({ name: NAME, app: APP, inForce: inForce.definition, edited });
  if (!derived.ok) throw new Error(derived.refusal.message);
  return keepStoredCells({ app: APP, edited, stored, derivation: derived.derivation });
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
});
