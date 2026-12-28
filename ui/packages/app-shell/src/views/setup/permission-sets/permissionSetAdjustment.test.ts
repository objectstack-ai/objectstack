// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41801 — the pure reading behind an app set's 「调整」 mode: the
 * served cells and count (S15), edit marks agreeing with served ones, restore,
 * the field edit that keeps an app's entry, enforced scope depths (R12), the
 * change log's cells, the supplemental set (objectstack#41800).
 */

import { describe, expect, it } from 'vitest';
import {
  adjustBaseOf,
  adjustableContentOf,
  adjustedCountOf,
  adjustmentOf,
  changedCellsBetween,
  inForceDefinitionOf,
  loggedCellChanges,
  marksFromEdit,
  marksFromServed,
  rowMarkOf,
  rowsOfDiff,
  scopeChoicesOf,
  supplementalPositionOf,
  withCellRestored,
  withFieldCells,
  withRowRestored,
} from './permissionSetAdjustment.js';
import type { ServedPermissionSetUsage, SetDefinition } from './permissionSetsModel.js';

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const ORG = 'com.objectstack.organization-customization';

/** CRM's sales set as the usage list serves it after S15 (`crm_account × allowExport` turned off). */
const S15: ServedPermissionSetUsage = {
  name: 'crm_sales_user',
  label: 'CRM 销售用户',
  _packageId: CRM,
  objects: { crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true }, crm_lead: { allowRead: true } },
  systemPermissions: ['crm.forecast'], tabPermissions: { crm: 'visible' },
  _adjustment: {
    status: 'adjusted', adjusted: true, packageId: PAIR,
    composed: {
      objects: { crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: false }, crm_lead: { allowRead: true } },
      systemPermissions: ['crm.forecast'], tabPermissions: { crm: 'visible' },
    },
    cells: [
      { kind: 'object', target: 'crm_account', cell: 'allowRead', source: 'app', value: true },
      { kind: 'object', target: 'crm_account', cell: 'allowExport', source: 'adjusted', value: false, appValue: true },
      { kind: 'object', target: 'crm_lead', cell: 'allowRead', source: 'app', value: true },
      { kind: 'systemPermission', target: 'crm.forecast', source: 'app', value: true },
      { kind: 'tab', target: 'crm', source: 'app', value: 'visible' },
    ],
  },
};

describe('[#41801] the served adjustment', () => {
  it('reads the cells and counts only the organization\'s (S15: one cell)', () => {
    const adj = adjustmentOf(S15);
    expect(adj?.status).toBe('adjusted');
    expect(adj?.packageId).toBe(PAIR);
    expect(adjustedCountOf(adj)).toBe(1);
    expect(adjustmentOf({ name: 'x' })).toBeNull();
    expect(adjustedCountOf(adjustmentOf({ name: 'x', _adjustment: { status: 'none', adjusted: false, cells: [] } }))).toBe(0);
  });

  it('draws the set in force — the server\'s composition — and keeps the app\'s item apart', () => {
    const inForce = inForceDefinitionOf(S15, adjustmentOf(S15));
    expect(inForce.objects?.crm_account?.allowExport).toBe(false);
    expect((S15.objects as Record<string, Record<string, unknown>>).crm_account.allowExport).toBe(true);
    expect(inForce.label).toBe('CRM 销售用户');
  });

  it('an unreadable row grants nothing in force; the edit starts from the app\'s set so 全部恢复 repairs it', () => {
    const broken: ServedPermissionSetUsage = {
      ...S15,
      _adjustment: { status: 'unreadable', adjusted: true, packageId: PAIR, reason: 'parse failed', composed: { objects: {} }, cells: [] },
    };
    const adj = adjustmentOf(broken);
    expect(inForceDefinitionOf(broken, adj).objects).toEqual({});
    expect(inForceDefinitionOf(broken, adj).systemPermissions).toBeUndefined();
    expect(adjustBaseOf(broken, adj).objects?.crm_account?.allowExport).toBe(true);
    expect(adjustedCountOf(adj)).toBe(0);
  });

  it('the door body is the four adjustable maps, whole, and nothing else', () => {
    const body = adjustableContentOf({ ...inForceDefinitionOf(S15, adjustmentOf(S15)), rowLevelSecurity: [] } as SetDefinition);
    expect(Object.keys(body).sort()).toEqual(['objects', 'systemPermissions', 'tabPermissions']);
  });
});

describe('[#41801] marks', () => {
  const app = (S15 as unknown) as SetDefinition;

  it('an edit\'s marks agree with the served marks on a saved state', () => {
    const adj = adjustmentOf(S15);
    const served = marksFromServed(adj);
    const edited = marksFromEdit(app, inForceDefinitionOf(S15, adj));
    expect([...edited.entries()]).toEqual([...served.entries()]);
    expect(served.get('object:crm_account:allowExport')).toEqual({ source: 'adjusted', appValue: true });
    expect(rowMarkOf(served, app, 'object', 'crm_account')).toBe('adjusted');
    expect(rowMarkOf(served, app, 'object', 'crm_lead')).toBeNull();
  });

  it('marks an added object (S17), a removed system function (S19) and a hidden app (S28)', () => {
    const edited: SetDefinition = {
      ...app,
      objects: { ...app.objects, showcase_project: { allowRead: true } },
      systemPermissions: [],
      tabPermissions: { crm: 'hidden' },
    };
    const marks = marksFromEdit(app, edited);
    expect(marks.get('object:showcase_project:allowRead')).toEqual({ source: 'added', appValue: undefined });
    expect(rowMarkOf(marks, app, 'object', 'showcase_project')).toBe('added');
    expect(marks.get('systemPermission:crm.forecast')).toEqual({ source: 'adjusted', appValue: true });
    expect(marks.get('tab:crm')).toEqual({ source: 'adjusted', appValue: 'visible' });
  });

  it('a row the app names is adjusted, though its only changed cell is one the app never stated, before and after the save (#45983)', () => {
    // The app grants read on crm_lead and says nothing of "Delete own".
    const inForce = { ...app, objects: { ...app.objects, crm_lead: { allowRead: true, allowDeleteOwn: true } } } as SetDefinition;
    const unsaved = marksFromEdit(app, inForce);
    expect([...unsaved.entries()]).toEqual([['object:crm_lead:allowDeleteOwn', { source: 'added', appValue: undefined }]]);
    const served = marksFromServed(adjustmentOf({
      ...S15,
      _adjustment: {
        status: 'adjusted', adjusted: true, packageId: PAIR, composed: { objects: inForce.objects },
        cells: [
          { kind: 'object', target: 'crm_lead', cell: 'allowRead', source: 'app', value: true },
          { kind: 'object', target: 'crm_lead', cell: 'allowDeleteOwn', source: 'added', value: true },
        ],
      },
    } as ServedPermissionSetUsage));
    expect([...served.entries()]).toEqual([...unsaved.entries()]);
    for (const marks of [unsaved, served]) expect(rowMarkOf(marks, app, 'object', 'crm_lead')).toBe('adjusted');
  });

  it('a field the app names with one cell unstated is adjusted too (#45983)', () => {
    const named = { ...app, fields: { 'crm_account.region': { readable: true } } } as SetDefinition;
    const marks = marksFromEdit(named, { ...named, fields: { 'crm_account.region': { readable: true, editable: true } } });
    expect(marks.get('field:crm_account.region:editable')?.source).toBe('added');
    expect(rowMarkOf(marks, named, 'field', 'crm_account.region')).toBe('adjusted');
  });

  it('marks a hidden field (S16): an added field entry marks the cells that differ from its object\'s grant', () => {
    // crm_account lets the set's holders edit, so the unnamed field reads readable and editable; hidden differs in both.
    const edited = withFieldCells(app, app, 'crm_account', 'budget', 'none');
    const marks = marksFromEdit(app, edited);
    expect(marks.get('field:crm_account.budget:readable')).toEqual({ source: 'added', appValue: undefined });
    expect(marks.get('field:crm_account.budget:editable')).toEqual({ source: 'added', appValue: undefined });
  });
});

describe('an unsaved mark on a field the app\'s set does not name follows the door\'s reading', () => {
  const app = (S15 as unknown) as SetDefinition;
  const inForce = inForceDefinitionOf(S15, adjustmentOf(S15));
  const readOnly = (def: SetDefinition, object: string, field: string, from: SetDefinition = app) =>
    withFieldCells(def, from, object, field, 'read');
  /** The field marks only: the set in force also carries S15's saved export cell. */
  const fieldMarks = (marks: ReturnType<typeof marksFromEdit>) => [...marks.keys()].filter((k) => k.startsWith('field:'));

  it('on an object the set lets its holders edit, read-only marks the edit cell as added', () => {
    const marks = marksFromEdit(app, readOnly(inForce, 'crm_account', 'region'));
    expect(marks.get('field:crm_account.region:editable')).toEqual({ source: 'added', appValue: undefined });
    expect(marks.has('field:crm_account.region:readable')).toBe(false);
    expect(rowMarkOf(marks, app, 'field', 'crm_account.region')).toBe('added');
  });

  it('through the set\'s \'*\' entry, and through modifyAllRecords, the same', () => {
    const wild = { name: 'ops', objects: { '*': { allowRead: true, allowEdit: true } } } as SetDefinition;
    expect(marksFromEdit(wild, readOnly(wild, 'crm_case', 'subject', wild)).get('field:crm_case.subject:editable'))
      .toEqual({ source: 'added', appValue: undefined });
    const admin = { name: 'admin', objects: { crm_account: { allowRead: true, modifyAllRecords: true } } } as SetDefinition;
    expect([...marksFromEdit(admin, readOnly(admin, 'crm_account', 'notes', admin)).keys()]).toEqual(['field:crm_account.notes:editable']);
    // The set's own entry answers before '*': an object it only lets holders read keeps no mark.
    const both = { name: 'both', objects: { '*': { allowRead: true, allowEdit: true }, crm_lead: { allowRead: true } } } as SetDefinition;
    expect(marksFromEdit(both, readOnly(both, 'crm_lead', 'source', both)).size).toBe(0);
  });

  it('on an object the set only lets its holders read, read-only is no difference and marks nothing', () => {
    expect(fieldMarks(marksFromEdit(app, readOnly(inForce, 'crm_lead', 'source')))).toEqual([]);
    const hidden = withFieldCells(inForce, app, 'crm_lead', 'source', 'none');
    expect(fieldMarks(marksFromEdit(app, hidden))).toEqual(['field:crm_lead.source:readable']);
  });

  it('on an object the set grants nothing on, the field reads hidden: read-only marks the read cell', () => {
    const added: SetDefinition = { ...inForce, objects: { ...inForce.objects, showcase_project: { allowRead: true } } };
    const marks = marksFromEdit(app, readOnly(added, 'showcase_project', 'budget'));
    expect(marks.get('field:showcase_project.budget:readable')).toEqual({ source: 'added', appValue: undefined });
    expect(marks.has('field:showcase_project.budget:editable')).toBe(false);
  });

  /** The usage list's answer after the read-only save on crm_account.region: the door stores `{ editable: false }`. */
  const SAVED: ServedPermissionSetUsage = {
    ...S15,
    _adjustment: {
      status: 'adjusted', adjusted: true, packageId: PAIR,
      composed: {
        objects: (S15._adjustment as { composed: { objects: unknown } }).composed.objects,
        fields: { 'crm_account.region': { editable: false } },
        systemPermissions: ['crm.forecast'], tabPermissions: { crm: 'visible' },
      },
      cells: [
        ...(S15._adjustment as { cells: unknown[] }).cells,
        { kind: 'field', target: 'crm_account.region', cell: 'editable', source: 'added', value: false },
      ],
    },
  } as ServedPermissionSetUsage;

  it('the unsaved marks are the saved ones: the door\'s served cells after the save', () => {
    const served = marksFromServed(adjustmentOf(SAVED));
    expect(served.get('field:crm_account.region:editable')).toEqual({ source: 'added', appValue: undefined });
    const unsaved = marksFromEdit(app, readOnly(inForce, 'crm_account', 'region'));
    expect([...unsaved.entries()].sort()).toEqual([...served.entries()].sort());
    // And on the saved state itself, drawn from the served composition.
    expect([...marksFromEdit(app, inForceDefinitionOf(SAVED, adjustmentOf(SAVED))).entries()].sort()).toEqual([...served.entries()].sort());
  });

  it('the save dialog lists the edit cell, the change log reads it, and 恢复 takes the entry out', () => {
    const edited = readOnly(inForce, 'crm_account', 'region');
    expect(changedCellsBetween(inForce, edited)).toEqual([
      { kind: 'field', target: 'crm_account.region', cell: 'editable', from: true, to: false, widened: false },
    ]);
    // The log has the row alone: what the field read before the first entry is not in it.
    expect(loggedCellChanges(null, { fields: { 'crm_account.region': { editable: false } } })).toEqual([
      { kind: 'field', target: 'crm_account.region', cell: 'editable', from: undefined, to: false, widened: false, fromUnknown: true },
    ]);
    const restored = withCellRestored(edited, app, 'field', 'crm_account.region', 'editable');
    expect(restored.fields).toBeUndefined();
    expect(fieldMarks(marksFromEdit(app, restored))).toEqual([]);
    // A hidden field restored to readable keeps the entry while its edit cell still differs.
    const hidden = withFieldCells(inForce, app, 'crm_account', 'region', 'none');
    const readable = withCellRestored(hidden, app, 'field', 'crm_account.region', 'readable');
    expect(fieldMarks(marksFromEdit(app, readable))).toEqual(['field:crm_account.region:editable']);
  });
});

describe('[#41801] restore and the edits an adjustment allows', () => {
  const app = (S15 as unknown) as SetDefinition;
  const inForce = inForceDefinitionOf(S15, adjustmentOf(S15));

  it('a cell restored takes the app\'s value back (S15 → S20)', () => {
    const restored = withCellRestored(inForce, app, 'object', 'crm_account', 'allowExport');
    expect(restored.objects?.crm_account?.allowExport).toBe(true);
    expect(marksFromEdit(app, restored).size).toBe(0);
  });

  it('a cell of an added object restored takes the entry out with its last cell', () => {
    const added: SetDefinition = { ...inForce, objects: { ...inForce.objects, showcase_project: { allowRead: true } } };
    const restored = withCellRestored(added, app, 'object', 'showcase_project', 'allowRead');
    expect(restored.objects?.showcase_project).toBeUndefined();
  });

  it('a row restored is the app\'s entry, or none', () => {
    expect(withRowRestored(inForce, app, 'object', 'crm_account').objects?.crm_account).toEqual(
      (S15.objects as Record<string, unknown>).crm_account,
    );
    const added: SetDefinition = { ...inForce, objects: { ...inForce.objects, showcase_project: { allowRead: true } } };
    expect(withRowRestored(added, app, 'object', 'showcase_project').objects?.showcase_project).toBeUndefined();
  });

  it('system functions and app visibility restore to the app\'s', () => {
    const removed: SetDefinition = { ...inForce, systemPermissions: [] };
    expect(withCellRestored(removed, app, 'systemPermission', 'crm.forecast').systemPermissions).toEqual(['crm.forecast']);
    const hidden: SetDefinition = { ...inForce, tabPermissions: { crm: 'hidden' } };
    expect(withCellRestored(hidden, app, 'tab', 'crm').tabPermissions).toEqual({ crm: 'visible' });
  });

  it('a field entry the app names keeps both cells written; an added one set back to full access is taken out', () => {
    const appWithField: SetDefinition = { ...app, fields: { 'crm_account.region': { readable: true, editable: false } } };
    const kept = withFieldCells(appWithField, appWithField, 'crm_account', 'region', 'edit');
    expect(kept.fields?.['crm_account.region']).toEqual({ readable: true, editable: true });
    const added = withFieldCells(appWithField, appWithField, 'crm_account', 'budget', 'read');
    expect(added.fields?.['crm_account.budget']).toEqual({ readable: true, editable: false });
    expect(withFieldCells(added, appWithField, 'crm_account', 'budget', 'edit').fields?.['crm_account.budget']).toBeUndefined();
  });
});

describe('[#41801 · R12] the scope select offers only the depths every build enforces', () => {
  it('own, company and org, plus the depth in force — never another hierarchy depth', () => {
    expect(scopeChoicesOf(undefined)).toEqual(['own', 'company', 'org']);
    expect(scopeChoicesOf('org')).toEqual(['own', 'company', 'org']);
    expect(scopeChoicesOf('unit')).toEqual(['own', 'unit', 'company', 'org']);
  });

  it('every depth once the server says the hierarchy resolver is mounted', () => {
    expect(scopeChoicesOf(undefined, true)).toEqual(['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org']);
  });
});

describe('[#41801] the change log', () => {
  const app = (S15 as unknown) as SetDefinition;
  const object = (target: string, cell: string) => ({ kind: 'object' as const, target, cell });

  it('names each changed cell with the value in force before and after; a widening is flagged (S42)', () => {
    const first = { objects: { crm_account: { allowExport: false } } };
    expect(loggedCellChanges(null, first)).toEqual([
      { ...object('crm_account', 'allowExport'), from: true, to: false, widened: false },
    ]);
    const second = { objects: { crm_account: { allowExport: false }, showcase_project: { allowRead: true } } };
    expect(loggedCellChanges(first, second)).toEqual([
      { ...object('showcase_project', 'allowRead'), from: false, to: true, widened: true },
    ]);
    // The customer's own value changed again: both values are stored.
    expect(loggedCellChanges(first, { objects: { crm_account: { allowExport: true } } })).toEqual([
      { ...object('crm_account', 'allowExport'), from: false, to: true, widened: true },
    ]);
  });

  it('a record depth: `company` and a unit depth each reach what the other does not, so either change is flagged', () => {
    const depth = (readScope: string) => ({ objects: { crm_account: { readScope } } });
    const widened = (from: string, to: string) => loggedCellChanges(depth(from), depth(to))[0]!.widened;
    expect([widened('unit_and_below', 'company'), widened('company', 'unit')]).toEqual([true, true]);
    expect([widened('own', 'company'), widened('company', 'org')]).toEqual([true, true]);
    expect([widened('org', 'company'), widened('company', 'own')]).toEqual([false, false]);
  });

  it('a cell put back to the app\'s says so, with no value and no widening: the app\'s value then is not stored', () => {
    const before = {
      objects: { crm_account: { allowExport: false, readScope: 'unit' } },
      fields: { 'crm_account.region': { editable: false } },
      systemPermissions: { add: ['crm.export'], remove: ['crm.forecast'] },
      tabPermissions: { crm: 'hidden' },
    };
    const toApp = { to: undefined, widened: false, toApp: true };
    expect(loggedCellChanges(before, {})).toEqual([
      { ...object('crm_account', 'allowExport'), from: false, ...toApp },
      { ...object('crm_account', 'readScope'), from: 'unit', ...toApp },
      { kind: 'field', target: 'crm_account.region', cell: 'editable', from: false, ...toApp },
      { kind: 'systemPermission', target: 'crm.export', from: true, ...toApp },
      { kind: 'systemPermission', target: 'crm.forecast', from: false, ...toApp },
      { kind: 'tab', target: 'crm', from: 'hidden', ...toApp },
    ]);
  });

  it('a system function first added or removed was the other way before', () => {
    expect(loggedCellChanges({ systemPermissions: { remove: ['crm.forecast'] } }, { systemPermissions: { remove: ['crm.forecast', 'crm.import'], add: ['crm.export'] } })).toEqual([
      { kind: 'systemPermission', target: 'crm.export', from: false, to: true, widened: true },
      { kind: 'systemPermission', target: 'crm.import', from: true, to: false, widened: false },
    ]);
  });

  it('a first scope, app visibility or field cell has no value before; later versions compare the stored ones', () => {
    const first = {
      objects: { crm_lead: { writeScope: 'own' } },
      fields: { 'crm_account.region': { readable: true } },
      tabPermissions: { crm: 'default_off' },
    };
    const set = { from: undefined, widened: false, fromUnknown: true };
    expect(loggedCellChanges(null, first)).toEqual([
      { ...object('crm_lead', 'writeScope'), to: 'own', ...set },
      { kind: 'field', target: 'crm_account.region', cell: 'readable', to: true, ...set },
      { kind: 'tab', target: 'crm', to: 'default_off', ...set },
    ]);
    const second = {
      objects: { crm_lead: { writeScope: 'org' } },
      fields: { 'crm_account.region': { readable: false } },
      tabPermissions: { crm: 'default_on' },
    };
    expect(loggedCellChanges(first, second)).toEqual([
      { ...object('crm_lead', 'writeScope'), from: 'own', to: 'org', widened: true },
      { kind: 'field', target: 'crm_account.region', cell: 'readable', from: true, to: false, widened: false },
      { kind: 'tab', target: 'crm', from: 'default_off', to: 'default_on', widened: true },
    ]);
  });

  it('a bit closed in a version that carries a \'*\' entry claims no value before; one opened does', () => {
    const unknown = { from: undefined, to: false, widened: false, fromUnknown: true };
    expect(loggedCellChanges(null, { objects: { '*': { allowExport: true, allowDelete: false }, crm_note: { allowExport: false, allowRead: true } } })).toEqual([
      { ...object('*', 'allowExport'), from: false, to: true, widened: true },
      { ...object('*', 'allowDelete'), ...unknown },
      { ...object('crm_note', 'allowExport'), ...unknown },
      { ...object('crm_note', 'allowRead'), from: false, to: true, widened: true },
    ]);
    // Also when an earlier version put the '*' entry there.
    const every = { '*': { allowExport: true } };
    expect(loggedCellChanges({ objects: every }, { objects: { ...every, crm_note: { allowExport: false } } })).toEqual([
      { ...object('crm_note', 'allowExport'), ...unknown },
    ]);
  });

  it('a version the door did not save claims no value before for a cell that first appears in it', () => {
    expect(loggedCellChanges(null, { objects: { crm_account: { allowExport: false } } }, { savedByDoor: false })).toEqual([
      { ...object('crm_account', 'allowExport'), from: undefined, to: false, widened: false, fromUnknown: true },
    ]);
  });

  it('takes both rows from the server\'s top-level comparison', () => {
    const { before, after } = rowsOfDiff({
      added: [{ path: 'tabPermissions', value: { crm: 'hidden' } }],
      removed: [],
      changed: [
        { path: 'objects', from: { a: { allowRead: true } }, to: { a: { allowRead: false } } },
        { path: 'basedOn', from: '4.0.0', to: '4.1.0' },
      ],
    });
    expect(before).toEqual({ objects: { a: { allowRead: true } } });
    expect(after).toEqual({ objects: { a: { allowRead: false } }, tabPermissions: { crm: 'hidden' } });
  });

  it('the save dialog lists what an edit changes against the set in force', () => {
    const inForce = inForceDefinitionOf(S15, adjustmentOf(S15));
    const edited = withCellRestored(inForce, app, 'object', 'crm_account', 'allowExport');
    expect(changedCellsBetween(inForce, edited)).toEqual([
      { kind: 'object', target: 'crm_account', cell: 'allowExport', from: false, to: true, widened: true },
    ]);
    const removedAdded = changedCellsBetween({ ...inForce, objects: { ...inForce.objects, x: { allowRead: true } } }, inForce);
    expect(removedAdded).toEqual([{ kind: 'object', target: 'x', cell: 'allowRead', from: true, to: false, widened: false }]);
  });
});

describe('[#41800 · #41801] the supplemental set reads 「仅此岗位使用」', () => {
  const set: ServedPermissionSetUsage = { name: 'position_sales_rep_extra', _packageId: ORG };
  it('only in the organization package, named for a position whose adjustment added it', () => {
    expect(supplementalPositionOf(set, () => ['position_sales_rep_extra'], ORG)).toBe('sales_rep');
    expect(supplementalPositionOf(set, () => [], ORG)).toBeNull();
    expect(supplementalPositionOf({ ...set, _packageId: CRM }, () => ['position_sales_rep_extra'], ORG)).toBeNull();
    expect(supplementalPositionOf({ name: 'other', _packageId: ORG }, () => ['other'], ORG)).toBeNull();
  });
});
