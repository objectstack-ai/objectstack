// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  ACCESS_ADJUSTMENT_CLASSES,
  appAccessSideOf,
  classifyAccessAdjustments,
  classifyAccessUpgradeAdjustments,
  isOwedAccessAdjustment,
  objectsOwnedByPair,
  readAccessAdjustmentRows,
  readAccessAdjustmentStanding,
  type AccessAdjustmentRegistry,
  type AccessAdjustmentRow,
} from './access-adjustment-findings.js';
import { fieldsBesideApp, type FieldsBesideApp } from './access-adjustment-fields.js';

/**
 * [ADR-0168 D2, D4] The one classification of the customer's access
 * adjustments the upgrade plan and the boot report read: one pin per class,
 * every cell kind, the design's scenarios S8, S9, S32, the five S34 orphans,
 * the three S35 cases and S36, the rename-evidence rule, and the registry
 * read (only the pair's rows; a disabled pair adjusts nothing).
 */

type Def = Record<string, unknown>;

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';

/** The app 4.0.0: what the customer adjusted against. */
const V400: Def = {
  id: CRM,
  version: '4.0.0',
  objects: [
    { name: 'crm_account', sharingModel: 'public_read_write', fields: { name: { type: 'text' }, credit_limit: { type: 'number' }, phone: { type: 'phone' }, fax: { type: 'phone' } } },
    { name: 'crm_opportunity', sharingModel: 'private', fields: { name: { type: 'text' } } },
    { name: 'crm_lead', fields: { name: { type: 'text' } } },
  ],
  positions: [
    { name: 'crm_sales_rep', permissionSets: ['crm_sales_user'] },
    { name: 'sales_manager', permissionSets: ['crm_sales_user', 'crm_manager'] },
  ],
  permissions: [
    {
      name: 'crm_sales_user',
      objects: {
        crm_account: { allowRead: true, allowEdit: true, allowExport: true },
        crm_lead: { allowRead: true, allowDelete: false },
      },
      systemPermissions: ['export_reports'],
      tabPermissions: { crm: 'visible' },
    },
    { name: 'crm_manager', objects: { crm_account: { allowRead: true } } },
    { name: 'crm_legacy', objects: { crm_account: { allowRead: true } } },
    { name: 'crm_quote_user', objects: { crm_account: { allowRead: true } } },
  ],
};

/** The app 4.1.0: the vendor's changes the scenarios name. */
const V410: Def = {
  id: CRM,
  version: '4.1.0',
  objects: [
    // S8: tightened to owner-only; S34 field cases: `phone` renamed to `mobile`, `fax` deleted.
    { name: 'crm_account', sharingModel: 'private', fields: { name: { type: 'text' }, credit_limit: { type: 'number' }, mobile: { type: 'phone', renamedFrom: ['phone'] } } },
    // S9: widened to everyone-reads.
    { name: 'crm_opportunity', sharingModel: 'public_read', fields: { name: { type: 'text' } } },
    { name: 'crm_lead', fields: { name: { type: 'text' } } },
  ],
  positions: [
    // S32: the app adds crm_quote_user; S34: sales_manager renamed (renamedFrom).
    { name: 'crm_sales_rep', permissionSets: ['crm_sales_user', 'crm_quote_user'] },
    { name: 'crm_sales_manager', renamedFrom: ['sales_manager'], permissionSets: ['crm_sales_user', 'crm_manager'] },
  ],
  permissions: [
    {
      name: 'crm_sales_user',
      // S35 case 3: the whole crm_lead row is gone. S36: export now off by the app too.
      objects: { crm_account: { allowRead: true, allowEdit: true, allowExport: false } },
      systemPermissions: ['export_reports', 'mass_email'],
      tabPermissions: { crm: 'visible' },
    },
    { name: 'crm_manager', objects: { crm_account: { allowRead: true } } },
    { name: 'crm_quote_user', objects: { crm_account: { allowRead: true } } },
    // crm_legacy is gone (deleted or renamed: nothing records which).
  ],
};

const row = (type: AccessAdjustmentRow['type'], name: string, body: Def | undefined): AccessAdjustmentRow => ({ type, name, base: CRM, pair: PAIR, body });
/** Each version as its objects are served with nothing beside it, unless `beside` says otherwise. */
const sides = (current: Def, previous?: Def, beside: FieldsBesideApp = () => new Map()) => ({
  current: (base: string) => (base === CRM ? appAccessSideOf(current, beside) : undefined),
  ...(previous ? { previous: (base: string) => (base === CRM ? appAccessSideOf(previous, beside) : undefined) } : {}),
});

describe('classifyAccessAdjustments — one pin per class', () => {
  it('in_force_wider_than_app — S8: the customer reads everyone, the app tightens to owner-only; acknowledgement required', () => {
    const [f] = classifyAccessAdjustments([row('object_extension', 'crm_account', { extend: 'crm_account', sharingModel: 'public_read' })], sides(V410, V400));
    expect(f).toMatchObject({
      class: 'in_force_wider_than_app', type: 'object_extension', name: 'crm_account', cell: 'sharingModel',
      value: 'public_read', appValue: 'private', appValueBefore: 'public_read_write', requiresAcknowledgement: true,
    });
  });

  it('a default visibility that lets more people change is wider, also where fewer people read', () => {
    const classOf = (app: string, sharingModel: string) => classifyAccessAdjustments(
      [row('object_extension', 'crm_quote', { extend: 'crm_quote', sharingModel })],
      sides({ ...V410, objects: [{ name: 'crm_quote', sharingModel: app, fields: { name: { type: 'text' } } }] }),
    )[0]!.class;
    expect(classOf('public_read', 'company_read_write')).toBe('in_force_wider_than_app');
    expect(classOf('public_read', 'public_read_company_write')).toBe('in_force_wider_than_app');
    expect(classOf('company_read_write', 'public_read')).toBe('in_force_wider_than_app');
    expect(classOf('public_read_company_write', 'company_read_write')).toBe('in_force_narrower_than_app');
    expect(classOf('company_read', 'company_read')).toBe('equal_to_app');
  });

  it('in_force_narrower_than_app — S9: the customer keeps owner-only, the app widens to everyone-reads; no acknowledgement', () => {
    const [f] = classifyAccessAdjustments([row('object_extension', 'crm_opportunity', { extend: 'crm_opportunity', sharingModel: 'private' })], sides(V410, V400));
    expect(f).toMatchObject({ class: 'in_force_narrower_than_app', value: 'private', appValue: 'public_read', appValueBefore: 'private', requiresAcknowledgement: false });
  });

  it('equal_to_app — S36 second version: the app turns export off too; cleanable, never cleaned', () => {
    const body = { extend: 'crm_sales_user', package: CRM, objects: { crm_account: { allowExport: false } } };
    const [f] = classifyAccessAdjustments([row('permission_extension', 'crm_sales_user', body)], sides(V410, V400));
    expect(f).toMatchObject({ class: 'equal_to_app', cell: 'objects.crm_account.allowExport', value: false, appValue: false, appValueBefore: true });
    // S36 third version: the app turns export back on, the customer's "off" is narrower again.
    const v420 = { ...V410, permissions: [{ name: 'crm_sales_user', objects: { crm_account: { allowRead: true, allowExport: true } } }] };
    expect(classifyAccessAdjustments([row('permission_extension', 'crm_sales_user', body)], sides(v420, V410))[0])
      .toMatchObject({ class: 'in_force_narrower_than_app', appValue: true, appValueBefore: false });
  });

  it('orphan_tightening_lost — S34: a field the customer hid is renamed (renamedFrom declares it)', () => {
    const body = { extend: 'crm_sales_user', package: CRM, fields: { 'crm_account.phone': { readable: false } } };
    const [f] = classifyAccessAdjustments([row('permission_extension', 'crm_sales_user', body)], sides(V410, V400));
    expect(f).toMatchObject({
      class: 'orphan_tightening_lost', cell: 'fields.crm_account.phone.readable', missing: 'crm_account.phone',
      renamedTo: 'crm_account.mobile', requiresAcknowledgement: true,
    });
  });

  it('orphan_harmless — S34: a field the customer hid is deleted (no renamedFrom names it)', () => {
    const body = { extend: 'crm_sales_user', package: CRM, fields: { 'crm_account.fax': { readable: false } } };
    const [f] = classifyAccessAdjustments([row('permission_extension', 'crm_sales_user', body)], sides(V410, V400));
    expect(f).toMatchObject({ class: 'orphan_harmless', missing: 'crm_account.fax', requiresAcknowledgement: false });
    expect(f.renamedTo).toBeUndefined();
  });

  it('unreadable — S35 case 3: the app drops the crm_lead row; delete-without-read closes the WHOLE set (D4.7)', () => {
    const body = { extend: 'crm_sales_user', package: CRM, objects: { crm_lead: { allowDelete: true } } };
    const findings = classifyAccessAdjustments([row('permission_extension', 'crm_sales_user', body)], sides(V410, V400));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ class: 'unreadable', type: 'permission_extension', name: 'crm_sales_user', requiresAcknowledgement: false });
    expect(findings[0].cell).toBeUndefined();
    expect(findings[0].reason).toMatch(/^objects\.crm_lead/);
    // Against 4.0.0, which still carries the row's read, the same patch composes and is wider.
    expect(classifyAccessAdjustments([row('permission_extension', 'crm_sales_user', body)], sides(V400))[0])
      .toMatchObject({ class: 'in_force_wider_than_app', cell: 'objects.crm_lead.allowDelete' });
  });

  it('vendor_added_set — S32: the app adds a set to a position the customer adjusted; information, in force', () => {
    const body = { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] };
    const findings = classifyAccessAdjustments([row('position_extension', 'crm_sales_rep', body)], sides(V410, V400));
    expect(findings.map((f) => [f.class, f.cell ?? f.set])).toEqual([
      ['in_force_wider_than_app', 'addSets.showcase_contributor'],
      ['vendor_added_set', 'crm_quote_user'],
    ]);
    expect(findings[1].requiresAcknowledgement).toBe(false);
    // The boot report has no previous version: no information class there.
    expect(classifyAccessAdjustments([row('position_extension', 'crm_sales_rep', body)], sides(V410)).map((f) => f.class))
      .toEqual(['in_force_wider_than_app']);
  });

  it('what an app\'s nested plugin ships is the app\'s: its object, position and permission set are there to adjust', () => {
    const app = {
      ...V400,
      plugins: [{
        name: 'crm-territory',
        objects: { crm_territory: { sharingModel: 'private', fields: { name: { type: 'text' } } } },
        positions: [{ name: 'crm_territory_lead', permissionSets: ['crm_sales_user'] }],
        permissions: [{ name: 'crm_territory_user', objects: { crm_account: { allowRead: true, allowEdit: true } } }],
      }],
    };
    const rows = [
      row('object_extension', 'crm_territory', { extend: 'crm_territory', sharingModel: 'public_read' }),
      row('position_extension', 'crm_territory_lead', { extend: 'crm_territory_lead', removeSets: ['crm_sales_user'] }),
      row('permission_extension', 'crm_territory_user', { extend: 'crm_territory_user', package: CRM, objects: { crm_account: { allowEdit: false } } }),
    ];
    const classes = (version: Def) => classifyAccessAdjustments(rows, sides(version)).map((f) => [f.class, f.name]);
    expect(classes(app)).toEqual([
      ['in_force_wider_than_app', 'crm_territory'],
      ['in_force_narrower_than_app', 'crm_territory_user'],
      ['in_force_narrower_than_app', 'crm_territory_lead'],
    ]);
    // CONTROL: the version that ships no such plugin.
    expect(classes(V400)).toEqual([
      ['orphan_tightening_lost', 'crm_territory_user'],
      ['orphan_harmless', 'crm_territory'],
      ['orphan_harmless', 'crm_territory_lead'],
    ]);
  });

  it('lists the classes in the declared order, the two fail-open classes first', () => {
    expect(ACCESS_ADJUSTMENT_CLASSES.slice(0, 2)).toEqual(['orphan_tightening_lost', 'in_force_wider_than_app']);
    const rows = [
      row('object_extension', 'crm_opportunity', { extend: 'crm_opportunity', sharingModel: 'private' }),
      row('permission_extension', 'crm_sales_user', { extend: 'crm_sales_user', package: CRM, fields: { 'crm_account.fax': { readable: false }, 'crm_account.phone': { readable: false } } }),
      row('object_extension', 'crm_account', { extend: 'crm_account', sharingModel: 'public_read' }),
    ];
    expect(classifyAccessAdjustments(rows, sides(V410, V400)).map((f) => f.class))
      .toEqual(['orphan_tightening_lost', 'in_force_wider_than_app', 'in_force_narrower_than_app', 'orphan_harmless']);
  });
});

describe('the rename evidence (S34, five cases)', () => {
  it('a deleted permission set: a patch that withholds nothing is harmless', () => {
    const [f] = classifyAccessAdjustments(
      [row('permission_extension', 'crm_legacy', { extend: 'crm_legacy', package: CRM, objects: { crm_account: { allowEdit: true } } })], sides(V410, V400));
    expect(f).toMatchObject({ class: 'orphan_harmless', missing: 'crm_legacy' });
  });

  it('a set gone under its name with a withholding patch: tightening lost (no set records a rename)', () => {
    for (const cells of [
      { objects: { crm_account: { allowExport: false } } },
      { objects: { crm_account: { readScope: 'own' } } },
      { fields: { 'crm_account.name': { editable: false } } },
      { systemPermissions: { remove: ['export_reports'] } },
      { tabPermissions: { crm: 'hidden' } },
    ]) {
      const [f] = classifyAccessAdjustments([row('permission_extension', 'crm_legacy', { extend: 'crm_legacy', package: CRM, ...cells })], sides(V410, V400));
      expect(f, JSON.stringify(cells)).toMatchObject({ class: 'orphan_tightening_lost', missing: 'crm_legacy', requiresAcknowledgement: true });
    }
  });

  it('a renamed position (renamedFrom): a row that removed a set loses its tightening, and names the new position', () => {
    const [f] = classifyAccessAdjustments([row('position_extension', 'sales_manager', { extend: 'sales_manager', removeSets: ['crm_manager'] })], sides(V410, V400));
    expect(f).toMatchObject({ class: 'orphan_tightening_lost', missing: 'sales_manager', renamedTo: 'crm_sales_manager' });
    const [added] = classifyAccessAdjustments([row('position_extension', 'sales_manager', { extend: 'sales_manager', addSets: [{ name: 'crm_quote_user' }] })], sides(V410, V400));
    expect(added).toMatchObject({ class: 'orphan_harmless', renamedTo: 'crm_sales_manager' });
  });

  it('a deleted position (no renamedFrom names it) is harmless, removals included', () => {
    const app = { ...V410, positions: [{ name: 'crm_sales_rep', permissionSets: ['crm_sales_user'] }] };
    const [f] = classifyAccessAdjustments([row('position_extension', 'sales_manager', { extend: 'sales_manager', removeSets: ['crm_manager'] })], sides(app, V400));
    expect(f).toMatchObject({ class: 'orphan_harmless', missing: 'sales_manager' });
  });

  it('a removeSets name: still declared ⇒ narrower; the app dropped it from the position ⇒ harmless; no set of that name ⇒ lost', () => {
    const app = { ...V410, positions: [{ name: 'crm_sales_rep', permissionSets: ['crm_quote_user'] }] };
    const body = { extend: 'crm_sales_rep', removeSets: ['crm_quote_user', 'crm_sales_user', 'crm_legacy'] };
    const byCell = new Map(classifyAccessAdjustments([row('position_extension', 'crm_sales_rep', body)], sides(app)).map((f) => [f.cell, f.class]));
    expect(byCell.get('removeSets.crm_quote_user')).toBe('in_force_narrower_than_app');
    expect(byCell.get('removeSets.crm_sales_user')).toBe('orphan_harmless');
    expect(byCell.get('removeSets.crm_legacy')).toBe('orphan_tightening_lost');
  });
});

describe('every cell kind', () => {
  const classOf = (cells: Def, app = V410) => classifyAccessAdjustments(
    [row('permission_extension', 'crm_sales_user', { extend: 'crm_sales_user', package: CRM, ...cells })], sides(app)).map((f) => [f.cell, f.class, f.appValue]);

  it('object bits: unset bits grant nothing, so a granted one is wider (S35 case 1: the app turns delete off)', () => {
    expect(classOf({ objects: { crm_account: { allowDelete: true, allowEdit: false } } })).toEqual([
      ['objects.crm_account.allowDelete', 'in_force_wider_than_app', false],
      ['objects.crm_account.allowEdit', 'in_force_narrower_than_app', true],
    ]);
  });

  it('an object the app\'s set does not name: a cell that closes is compared with the \'*\' entry, one that grants is the customer\'s', () => {
    const app = { ...V410, permissions: [{ name: 'crm_sales_user', objects: { '*': { allowRead: true, allowCreate: true, readScope: 'org' } } }] };
    expect(classOf({ objects: { crm_case: { allowRead: true, allowCreate: false, allowExport: false, readScope: 'own' } } }, app)).toEqual([
      ['objects.crm_case.allowRead', 'in_force_wider_than_app', false],
      ['objects.crm_case.allowCreate', 'in_force_narrower_than_app', true],
      ['objects.crm_case.readScope', 'in_force_narrower_than_app', 'org'],
      ['objects.crm_case.allowExport', 'equal_to_app', false],
    ]);
  });

  it('an object the app\'s set does not name, beside the \'*\' entry as the customer set it: closed where the row opens \'*\' is narrower, closed where the row closes \'*\' is equal', () => {
    const app = { ...V410, permissions: [{ name: 'crm_sales_user', objects: { '*': { allowRead: true, allowCreate: true, allowExport: false, readScope: 'own' } } }] };
    expect(classOf({
      objects: {
        '*': { allowCreate: false, allowExport: true, readScope: 'org' },
        crm_case: { allowRead: true, allowCreate: false, allowExport: false, readScope: 'own' },
      },
    }, app)).toEqual([
      ['objects.*.allowExport', 'in_force_wider_than_app', false],
      ['objects.*.readScope', 'in_force_wider_than_app', 'own'],
      ['objects.crm_case.allowRead', 'in_force_wider_than_app', false],
      ['objects.*.allowCreate', 'in_force_narrower_than_app', true],
      ['objects.crm_case.allowExport', 'in_force_narrower_than_app', true],
      ['objects.crm_case.readScope', 'in_force_narrower_than_app', 'org'],
      ['objects.crm_case.allowCreate', 'equal_to_app', false],
    ]);
  });

  it('record scopes, by depth (an unset scope reads as own)', () => {
    expect(classOf({ objects: { crm_account: { readScope: 'unit' } } })).toEqual([['objects.crm_account.readScope', 'in_force_wider_than_app', 'own']]);
    const app = { ...V410, permissions: [{ name: 'crm_sales_user', objects: { crm_account: { allowRead: true, readScope: 'org' } } }] };
    expect(classOf({ objects: { crm_account: { readScope: 'unit' } } }, app)).toEqual([['objects.crm_account.readScope', 'in_force_narrower_than_app', 'org']]);
  });

  it('`company` beside a unit scope: neither covers the other, so either counts as wider', () => {
    const classed = (value: string, shipped: string) => classOf(
      { objects: { crm_account: { readScope: value } } },
      { ...V410, permissions: [{ name: 'crm_sales_user', objects: { crm_account: { allowRead: true, readScope: shipped } } }] },
    ).map(([, name]) => name);
    expect([classed('company', 'unit_and_below'), classed('unit', 'company')]).toEqual([['in_force_wider_than_app'], ['in_force_wider_than_app']]);
    expect([classed('company', 'org'), classed('own', 'company')]).toEqual([['in_force_narrower_than_app'], ['in_force_narrower_than_app']]);
  });

  it('field cells: an unlisted field reads, and edits where the object does', () => {
    expect(classOf({ fields: { 'crm_account.name': { readable: false, editable: true } } })).toEqual([
      ['fields.crm_account.name.readable', 'in_force_narrower_than_app', true],
      ['fields.crm_account.name.editable', 'equal_to_app', true],
    ]);
  });

  it('a field the app\'s set does not name, beside its object as the customer set it: closed under an opened object is narrower, open under a closed one is wider', () => {
    const app = { ...V410, permissions: [{ name: 'crm_sales_user', objects: { crm_account: { allowRead: true, allowEdit: true }, crm_lead: { allowRead: true } } }] };
    expect(classOf({
      objects: { crm_account: { allowEdit: false }, crm_lead: { allowEdit: true } },
      fields: { 'crm_account.name': { editable: true }, 'crm_lead.name': { editable: false } },
    }, app)).toEqual([
      ['fields.crm_account.name.editable', 'in_force_wider_than_app', false],
      ['objects.crm_lead.allowEdit', 'in_force_wider_than_app', false],
      ['fields.crm_lead.name.editable', 'in_force_narrower_than_app', true],
      ['objects.crm_account.allowEdit', 'in_force_narrower_than_app', true],
    ]);
    // The object as the app has it: the same cells change nothing.
    expect(classOf({ fields: { 'crm_account.name': { editable: true }, 'crm_lead.name': { editable: false } } }, app)).toEqual([
      ['fields.crm_account.name.editable', 'equal_to_app', true],
      ['fields.crm_lead.name.editable', 'equal_to_app', false],
    ]);
  });

  it('feature permissions: an add the app now ships is equal, a removal of what it ships is narrower', () => {
    expect(classOf({ systemPermissions: { add: ['mass_email', 'manage_users'], remove: ['export_reports', 'gone_bit'] } })).toEqual([
      ['systemPermissions.manage_users', 'in_force_wider_than_app', false],
      ['systemPermissions.export_reports', 'in_force_narrower_than_app', true],
      ['systemPermissions.gone_bit', 'equal_to_app', false],
      ['systemPermissions.mass_email', 'equal_to_app', true],
    ]);
  });

  it('tabs, by the merge rank (hidden < default_off < visible < default_on)', () => {
    expect(classOf({ tabPermissions: { crm: 'hidden', sales: 'default_on' } })).toEqual([
      ['tabPermissions.sales', 'in_force_wider_than_app', 'visible'],
      ['tabPermissions.crm', 'in_force_narrower_than_app', 'visible'],
    ]);
  });

  it('a position: an added set the app now distributes itself is equal', () => {
    const findings = classifyAccessAdjustments([row('position_extension', 'crm_sales_rep', { extend: 'crm_sales_rep', addSets: [{ name: 'crm_quote_user' }] })], sides(V410, V400));
    expect(findings.map((f) => [f.class, f.cell, f.appValueBefore])).toEqual([['equal_to_app', 'addSets.crm_quote_user', false]]);
  });

  it('the object default visibility: an unreadable value, a removed object, an object that no longer takes the key', () => {
    const app = { ...V410, objects: [...(V410.objects as Def[]), { name: 'crm_note', sharingModel: 'controlled_by_parent', fields: { account: { type: 'master_detail', reference: 'crm_account' } } }] };
    const findings = classifyAccessAdjustments([
      row('object_extension', 'crm_account', { extend: 'crm_account', sharingModel: 'everyone' }),
      row('object_extension', 'crm_gone', { extend: 'crm_gone', sharingModel: 'private' }),
      row('object_extension', 'crm_note', { extend: 'crm_note', sharingModel: 'private' }),
    ], sides(app));
    expect(findings.map((f) => [f.name, f.class, f.missing ?? f.reason])).toEqual([
      ['crm_note', 'orphan_tightening_lost', 'controlled_by_parent'],
      ['crm_account', 'unreadable', "sharingModel \"everyone\" is not one of private, company_read, company_read_write, public_read, public_read_company_write, public_read_write"],
      ['crm_gone', 'orphan_harmless', 'crm_gone'],
    ]);
  });

  it('an unreadable row: a body that is no object, a key the shape does not carry, a row filed under another name', () => {
    const findings = classifyAccessAdjustments([
      row('permission_extension', 'crm_sales_user', undefined),
      row('position_extension', 'crm_sales_rep', { extend: 'crm_sales_rep', label: 'x' }),
      row('permission_extension', 'crm_manager', { extend: 'crm_sales_user', package: CRM }),
    ], sides(V410));
    expect(findings.map((f) => f.class)).toEqual(['unreadable', 'unreadable', 'unreadable']);
  });
});

/**
 * A field cell is judged against the object as it is served: the app's version
 * and what the object carries beside it (`fieldsBesideApp`). The registry here
 * answers the object's layers as the engine's does: the app's own definition
 * with the platform's columns filled in, each extension, the environment's
 * overlay.
 */
describe('a field cell is judged against the object as it is served', () => {
  const OTHER = 'com.example.addon';
  const SET = 'crm_sales_user';
  const text = { type: 'text' };
  type Layer = { packageId?: string; ownership: string; definition?: unknown };
  const own = (fields: Def = {}): Layer => ({
    packageId: CRM, ownership: 'own',
    definition: { name: 'crm_account', fields: { name: text, credit_limit: text, phone: text, fax: text, created_by: text, owner_id: text, ...fields } },
  });
  const extend = (packageId: string, fields: Def, marks: Def = {}): Layer => ({ packageId, ownership: 'extend', definition: { name: 'crm_account', fields, ...marks } });
  /** The registry with 4.0.0 installed and `layers` on the account. */
  const registry = (layers: Layer[], installed: Def = V400) => ({
    getPackage: (id: string) => (id === CRM ? { manifest: installed } : undefined),
    getObjectContributors: (object: string) => (object === 'crm_account' ? layers : []),
  });
  const judged = (version: Def, field: string, cell: Def, beside: FieldsBesideApp) => {
    const body = { extend: SET, package: CRM, fields: { [`crm_account.${field}`]: cell } };
    return classifyAccessAdjustments([row('permission_extension', SET, body)], sides(version, undefined, beside))
      .map((f) => [f.class, f.cell, f.renamedTo ?? null]);
  };
  const at = (field: string, cell = 'readable') => `fields.crm_account.${field}.${cell}`;

  it('a field the pair adds: a closed cell is narrower than the app, an open one equal to it, in each version', () => {
    const beside = fieldsBesideApp(registry([own(), extend(PAIR, { region__c: text })]), CRM);
    for (const version of [V400, V410]) {
      expect(judged(version, 'region__c', { readable: false, editable: false }, beside)).toEqual([
        ['in_force_narrower_than_app', at('region__c', 'editable'), null],
        ['in_force_narrower_than_app', at('region__c'), null],
      ]);
      expect(judged(version, 'region__c', { readable: true }, beside)).toEqual([['equal_to_app', at('region__c'), null]]);
    }
  });

  it('every layer beside the app counts, a disabled package\'s too: another package\'s extension, the app\'s own, the environment\'s overlay, a field the owner\'s layer holds beyond the app body', () => {
    // The layers the registry answers are the same whether or not a package is disabled.
    const beside = fieldsBesideApp(registry([
      own({ added_here: text }), extend(OTHER, { score: text }), extend(CRM, { self_added: text }),
      { ownership: 'overlay', definition: { name: 'crm_account', fields: { name: text, note: text } } },
    ]), CRM);
    for (const field of ['added_here', 'score', 'self_added', 'note']) {
      expect(judged(V400, field, { readable: false }, beside), field).toEqual([['in_force_narrower_than_app', at(field), null]]);
    }
    expect(judged(V400, 'never_there', { readable: false }, beside)).toEqual([['orphan_harmless', at('never_there'), null]]);
  });

  it('a column the platform adds counts by what the version judged declares, not by what is installed', () => {
    const beside = fieldsBesideApp(registry([own()]), CRM);
    expect(judged(V400, 'created_by', { readable: false }, beside)).toEqual([['in_force_narrower_than_app', at('created_by'), null]]);
    expect(judged(V400, 'owner_id', { readable: false }, beside)).toEqual([['in_force_narrower_than_app', at('owner_id'), null]]);
    // A version whose account has no owner: the platform adds no such column to it.
    const ownerless = { ...V400, objects: [{ ...(V400.objects as Def[])[0], ownership: 'org' }] };
    expect(judged(ownerless, 'owner_id', { readable: false }, beside)).toEqual([['orphan_harmless', at('owner_id'), null]]);
  });

  it('a field the version judged drops is gone, although the registry still serves the installed one', () => {
    const beside = fieldsBesideApp(registry([own(), extend(PAIR, { region__c: text })]), CRM);
    expect(judged(V400, 'fax', { readable: false }, beside)).toEqual([['in_force_narrower_than_app', at('fax'), null]]);
    expect(judged(V410, 'fax', { readable: false }, beside)).toEqual([['orphan_harmless', at('fax'), null]]);
    expect(judged(V410, 'phone', { readable: false }, beside)).toEqual([['orphan_tightening_lost', at('phone'), 'crm_account.mobile']]);
    // Dropped by the app and added beside it: it is still there.
    const added = fieldsBesideApp(registry([own(), extend(PAIR, { fax: text })]), CRM);
    expect(judged(V410, 'fax', { readable: false }, added)).toEqual([['in_force_narrower_than_app', at('fax'), null]]);
  });

  it('an object whose layers could not be read, or were read in part: no field of it is taken for gone, and a closed cell on one the app renamed asks for acknowledgement', () => {
    const unread: Array<[string, FieldsBesideApp]> = [
      ['no reader', () => undefined],
      ['a registry that answers no layers', fieldsBesideApp({ getPackage: () => ({ manifest: V400 }) }, CRM)],
      ['an object with no layer', fieldsBesideApp(registry([]), CRM)],
      ['an object with no owner\'s layer', fieldsBesideApp(registry([extend(PAIR, { region__c: text })]), CRM)],
      ['a stored row held for its default visibility alone', fieldsBesideApp(registry([own(), extend(PAIR, {}, { _accessKeyOnly: true })]), CRM)],
      ['a stored row whose body could not be read', fieldsBesideApp(registry([own(), extend(PAIR, {}, { _unreadableBody: true })]), CRM)],
    ];
    for (const [name, beside] of unread) {
      expect(beside('crm_account'), name).toBeUndefined();
      expect(judged(V410, 'fax', { readable: false }, beside), name).toEqual([['in_force_narrower_than_app', at('fax'), null]]);
      // A rename the app declares may have moved the values: the closed cell asks for acknowledgement, the open one does not.
      expect(judged(V410, 'phone', { readable: false, editable: true }, beside), name).toEqual([
        ['orphan_tightening_lost', at('phone'), 'crm_account.mobile'],
        ['equal_to_app', at('phone', 'editable'), null],
      ]);
      // A platform column is there whatever is beside the app.
      expect(judged(V410, 'created_by', { readable: false }, beside), name).toEqual([['in_force_narrower_than_app', at('created_by'), null]]);
    }
    // A caller that hands no reader at all: a side read off the body alone, and one built by hand without the member.
    expect(appAccessSideOf(V410)).not.toHaveProperty('fieldsBeside');
    const [f] = classifyAccessAdjustments(
      [row('permission_extension', SET, { extend: SET, package: CRM, fields: { 'crm_account.fax': { readable: false } } })],
      { current: () => appAccessSideOf(V410) },
    );
    expect(f.class).toBe('in_force_narrower_than_app');
    // CONTROL: read in full, the same field is gone.
    expect(judged(V410, 'fax', { readable: false }, fieldsBesideApp(registry([own()]), CRM))).toEqual([['orphan_harmless', at('fax'), null]]);
  });

  it('a field the app renamed: while another layer carries a field of the old name, every cell is judged on that field', () => {
    const beside = fieldsBesideApp(registry([own(), extend(PAIR, { phone: text })]), CRM);
    expect(judged(V410, 'phone', { readable: false, editable: true }, beside)).toEqual([
      ['in_force_narrower_than_app', at('phone'), null],
      ['equal_to_app', at('phone', 'editable'), null],
    ]);
    // CONTROL: with no layer that carries it, the closed cell is lost under the new name.
    expect(judged(V410, 'phone', { readable: false, editable: true }, fieldsBesideApp(registry([own()]), CRM))).toEqual([
      ['orphan_tightening_lost', at('phone'), 'crm_account.mobile'],
      ['orphan_harmless', at('phone', 'editable'), 'crm_account.mobile'],
    ]);
  });

  it('each app\'s sides are read once, however many rows its pair holds', () => {
    const asked: string[] = [];
    const rows = [SET, 'crm_manager'].map((name) => row('permission_extension', name, { extend: name, package: CRM, fields: { 'crm_account.name': { readable: false } } }));
    const side = (version: Def, label: string) => (base: string) => { asked.push(`${label} ${base}`); return appAccessSideOf(version); };
    expect(classifyAccessAdjustments(rows, { current: side(V410, 'current'), previous: side(V400, 'previous') })).toHaveLength(2);
    expect(asked).toEqual([`current ${CRM}`, `previous ${CRM}`]);
  });

  it('a field another package added and renamed: lost under the new name, and in force while the old one is there', () => {
    const renamed = { grade: { type: 'text', renamedFrom: ['score'] } };
    expect(judged(V400, 'score', { readable: false }, fieldsBesideApp(registry([own(), extend(OTHER, renamed)]), CRM)))
      .toEqual([['orphan_tightening_lost', at('score'), 'crm_account.grade']]);
    expect(judged(V400, 'score', { readable: false }, fieldsBesideApp(registry([own(), extend(OTHER, renamed), extend(PAIR, { score: text })]), CRM)))
      .toEqual([['in_force_narrower_than_app', at('score'), null]]);
  });

  it('a package read in place of the registry: its extensions come from the body it is given, and none from a package that is not there', () => {
    const layers = [own(), extend(OTHER, { score: text }), extend(PAIR, { region__c: text })];
    const body = { id: OTHER, objectExtensions: [{ extend: 'crm_account', fields: { grade: text } }, { extend: 'crm_lead', fields: { heat: text } }] };
    expect([...fieldsBesideApp(registry(layers), CRM, new Map([[OTHER, body]]))('crm_account')!.keys()]).toEqual(['region__c', 'grade']);
    expect([...fieldsBesideApp(registry(layers), CRM, new Map([[OTHER, undefined]]))('crm_account')!.keys()]).toEqual(['region__c']);
    expect([...fieldsBesideApp(registry(layers), CRM)('crm_account')!.keys()]).toEqual(['score', 'region__c']);
  });
});

describe('a permission cell on an object the pair itself created (objectstack#47920)', () => {
  const VISIT = 'crm_custom_visit';
  const SET = 'crm_sales_user';
  /** The layers the registry serves: the pair owns the visit, extends the account, and another package owns the reading. */
  const layers: Record<string, Array<{ packageId?: string; ownership: string }>> = {
    [VISIT]: [{ packageId: PAIR, ownership: 'own' }, { packageId: 'com.example.scoring', ownership: 'extend' }],
    crm_account: [{ packageId: CRM, ownership: 'own' }, { packageId: PAIR, ownership: 'extend' }],
    scale_reading: [{ packageId: 'com.example.scale', ownership: 'own' }],
  };
  const ownedByPair = objectsOwnedByPair({ getObjectContributors: (object) => layers[object] ?? [] });
  const set = (name: string, cells: Def) => row('permission_extension', name, { extend: name, package: CRM, ...cells });
  const classify = (rows: AccessAdjustmentRow[], current: Def = V400, previous?: Def) =>
    classifyAccessAdjustments(rows, { ...sides(current, previous), ownedByPair }).map((f) => [f.class, f.cell, f.requiresAcknowledgement]);
  const onVisit = { objects: { [VISIT]: { allowRead: true, allowExport: false } }, fields: { [`${VISIT}.note`]: { readable: false }, [`${VISIT}.score`]: { readable: false } } };

  it('the pair owns only the object whose own layer it holds: not one it extends, another package\'s, or one nothing serves', () => {
    expect([VISIT, 'crm_account', 'scale_reading', 'crm_gone', '*'].map((object) => ownedByPair(PAIR, object))).toEqual([true, false, false, false, false]);
    expect(ownedByPair(CRM, 'crm_account')).toBe(true);
    expect(objectsOwnedByPair({})(PAIR, VISIT)).toBe(false);
  });

  it('is no finding, and neither is one on its field; without the reading every cell is judged', () => {
    expect(classify([set(SET, onVisit)])).toEqual([]);
    expect(classifyAccessAdjustments([set(SET, onVisit)], sides(V400))).toHaveLength(4);
  });

  it('every cell on an object of the app, of a third package, and on one the version dropped is listed beside it', () => {
    const cells = {
      objects: { ...onVisit.objects, crm_account: { allowDelete: true }, scale_reading: { allowRead: true }, crm_gone: { allowExport: false } },
      fields: { ...onVisit.fields, 'crm_account.name': { readable: false } },
    };
    expect(classify([set(SET, cells)])).toEqual([
      ['in_force_wider_than_app', 'objects.crm_account.allowDelete', true],
      ['in_force_wider_than_app', 'objects.scale_reading.allowRead', true],
      ['in_force_narrower_than_app', 'fields.crm_account.name.readable', false],
      ['equal_to_app', 'objects.crm_gone.allowExport', false],
    ]);
  });

  it('where the app drops the set: withheld on the pair\'s own object alone is harmless, beside one real tightening it still asks', () => {
    expect(classify([set('crm_legacy', onVisit)], V410, V400)).toEqual([['orphan_harmless', undefined, false]]);
    expect(classify([set('crm_legacy', { ...onVisit, objects: { ...onVisit.objects, crm_account: { allowEdit: false } } })], V410, V400))
      .toEqual([['orphan_tightening_lost', undefined, true]]);
  });

  it('a cell there that makes the whole set unreadable is still said: the app\'s set grants nothing', () => {
    expect(classify([set(SET, { objects: { [VISIT]: { allowDelete: true } } })])).toEqual([['unreadable', undefined, false]]);
  });

  it('an object the incoming version ships itself is the app\'s: its cells are listed as they were, marked unchanged', () => {
    const taken = { ...V410, objects: [...(V410.objects as Def[]), { name: VISIT, fields: { note: { type: 'text' } } }] };
    const both = { current: sides(taken).current, previous: sides(V400).current, ownedByPair };
    expect(classifyAccessUpgradeAdjustments([set(SET, { objects: { [VISIT]: { allowRead: true } } })], both))
      .toEqual([expect.objectContaining({ cell: `objects.${VISIT}.allowRead`, unchanged: true })]);
    expect(classify([set(SET, { objects: { [VISIT]: { allowRead: true } } })], taken)).toEqual([['in_force_wider_than_app', `objects.${VISIT}.allowRead`, true]]);
  });

  it('an upgrade marks the rest unchanged as before', () => {
    const rows = [set(SET, { ...onVisit, objects: { ...onVisit.objects, scale_reading: { allowRead: true } } })];
    const both = { current: sides(V410).current, previous: sides(V400).current, ownedByPair };
    expect(classifyAccessUpgradeAdjustments(rows, both).map((f) => [f.cell, f.unchanged])).toEqual([['objects.scale_reading.allowRead', true]]);
  });
});

describe('readAccessAdjustmentRows', () => {
  const registry = (disabled: string[] = []): AccessAdjustmentRegistry => ({
    // As the engine registry: a disabled package's items are not listed.
    listItems: (type) => (disabled.includes(PAIR) ? [] : type === 'position_extension'
      ? [{ name: 'crm_sales_rep', _packageId: PAIR, extend: 'crm_sales_rep', removeSets: ['crm_sales_user'] }, { name: 'crm_sales_rep', _packageId: 'com.example.other', extend: 'crm_sales_rep' }]
      : type === 'permission_extension' ? [{ name: 'crm_sales_user', _packageId: PAIR, _unreadableBody: true }] : []),
    getObjectExtensionsOf: (id) => (id === PAIR
      ? [{ extend: 'crm_account', sharingModel: 'public_read' }, { extend: 'crm_lead', fields: { note__c: { type: 'text' } } }]
      : []),
    getAllPackages: () => [{ manifest: { id: CRM } }, { manifest: { id: PAIR } }],
    isPackageDisabled: (id) => disabled.includes(id ?? ''),
  });

  it('reads only the pair\'s rows, peels the envelope, and keeps an object extension only when it writes sharingModel', () => {
    expect(readAccessAdjustmentRows(registry())).toEqual([
      { type: 'position_extension', name: 'crm_sales_rep', base: CRM, pair: PAIR, body: { extend: 'crm_sales_rep', removeSets: ['crm_sales_user'] } },
      { type: 'permission_extension', name: 'crm_sales_user', base: CRM, pair: PAIR, body: undefined },
      { type: 'object_extension', name: 'crm_account', base: CRM, pair: PAIR, body: { extend: 'crm_account', sharingModel: 'public_read' } },
    ]);
  });

  it('a disabled pair adjusts nothing; a base filter reads only those apps', () => {
    expect(readAccessAdjustmentRows(registry([PAIR]))).toEqual([]);
    expect(readAccessAdjustmentRows(registry(), ['com.example.other'])).toEqual([]);
  });
});

describe('classifyAccessUpgradeAdjustments: what one upgrade changes (ruling 7882563871)', () => {
  const APP = 'com.example.crm';
  const side = (sharingModel: string, sets: string[]) => appAccessSideOf({
    objects: [{ name: 'crm_account', sharingModel, fields: {} }],
    positions: [{ name: 'crm_sales_rep', permissionSets: sets }],
    permissions: [{ name: 'crm_sales_user', objects: {} }, { name: 'crm_quote_user', objects: {} }],
  });
  const row = (type: string, name: string, body: Record<string, unknown>) => ({ type, name, base: APP, pair: `${APP}.custom`, body }) as never;
  const rows = [
    row('object_extension', 'crm_account', { extend: 'crm_account', sharingModel: 'public_read_write' }),
    row('position_extension', 'crm_sales_rep', { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor' }], removeSets: ['crm_sales_user'] }),
    row('permission_extension', 'crm_sales_user', { extend: 'crm_sales_user', package: APP, objects: { crm_account: { allowRead: true } }, systemPermissions: { add: ['export_reports'] } }),
  ];
  const brief = (findings: ReturnType<typeof classifyAccessUpgradeAdjustments>) => findings.map((f) => [f.class, f.cell ?? f.set, f.unchanged ?? null]);

  it('marks every finding the installed version already gave, of any class; the changed one and the new one stay unmarked', () => {
    const findings = classifyAccessUpgradeAdjustments(rows, {
      previous: () => side('public_read', ['crm_sales_user']),
      current: () => side('private', ['crm_sales_user', 'crm_quote_user']),
    });
    expect(brief(findings)).toEqual([
      ['in_force_wider_than_app', 'sharingModel', null],
      ['in_force_wider_than_app', 'objects.crm_account.allowRead', true],
      ['in_force_wider_than_app', 'systemPermissions.export_reports', true],
      ['in_force_wider_than_app', 'addSets.showcase_contributor', true],
      ['in_force_narrower_than_app', 'removeSets.crm_sales_user', true],
      ['vendor_added_set', 'crm_quote_user', null],
    ]);
  });

  it('with no installed version to compare, marks nothing', () => {
    const findings = classifyAccessUpgradeAdjustments(rows, { previous: () => undefined, current: () => side('private', ['crm_sales_user']) });
    expect(findings).toHaveLength(5);
    expect(findings.some((f) => f.unchanged)).toBe(false);
  });
});

describe('readAccessAdjustmentStanding and isOwedAccessAdjustment: what is still owed after an upgrade', () => {
  const row = (type: AccessAdjustmentRow['type'], name: string, basedOn?: string, base = CRM): AccessAdjustmentRow =>
    ({ type, name, base, pair: `${base}.custom`, body: { extend: name, ...(basedOn !== undefined ? { basedOn } : {}) } });
  const finding = (type: AccessAdjustmentRow['type'], name: string, cell: string | undefined, pkg = CRM) =>
    ({ class: 'in_force_wider_than_app', type, name, package: pkg, ...(cell !== undefined ? { cell } : {}), requiresAcknowledgement: true }) as const;
  const SET = 'permission_extension';

  it('carries the row\'s basedOn, and marks exactly the recorded cell of the recorded row at that basedOn, per app', () => {
    const OTHER = 'com.example.other';
    const rows = [row(SET, 'a', '4.0.0'), row(SET, 'b', '4.1.0'), row(SET, 'c'), row(SET, 'a', '4.0.0', OTHER), { ...row(SET, 'd'), body: undefined }];
    const findings = [
      finding(SET, 'a', 'x'), finding(SET, 'a', 'y'), finding(SET, 'a', undefined), finding(SET, 'b', 'x'),
      finding(SET, 'c', 'x'), finding(SET, 'a', 'x', OTHER), finding(SET, 'd', undefined),
    ];
    const cell = (name: string, basedOn: string) => ({ type: SET, name, cell: 'x', basedOn });
    const standing = readAccessAdjustmentStanding(findings, rows, (base) => (base === CRM ? [cell('a', '4.0.0'), cell('b', '4.0.0'), cell('c', '4.0.0')] : undefined));
    expect(standing.map((f) => [f.name, f.cell ?? null, f.basedOn ?? null, f.unchanged ?? null])).toEqual([
      ['a', 'x', '4.0.0', true], ['a', 'y', '4.0.0', null], ['a', null, '4.0.0', null],
      // Written since the record; no basedOn; another app; an unreadable row.
      ['b', 'x', '4.1.0', null], ['c', 'x', null, null], ['a', 'x', '4.0.0', null], ['d', null, null, null],
    ]);
    // Nothing else of a finding moves.
    expect(standing.map(({ basedOn: _b, unchanged: _u, ...f }) => f)).toEqual(findings);
  });

  it('is owed unless the upgrade left it as it was or its row was kept on the installed version; the unknown is owed', () => {
    const f = finding(SET, 'a', 'x');
    expect(isOwedAccessAdjustment({ ...f, basedOn: '4.0.0' }, '4.1.0')).toBe(true);
    expect(isOwedAccessAdjustment({ ...f, basedOn: '4.0.0', unchanged: true }, '4.1.0')).toBe(false);
    expect(isOwedAccessAdjustment({ ...f, basedOn: '4.1.0' }, '4.1.0')).toBe(false);
    expect(isOwedAccessAdjustment(f, '4.1.0')).toBe(true);
    expect(isOwedAccessAdjustment(f, undefined)).toBe(true);
    expect(isOwedAccessAdjustment({ ...f, basedOn: '4.1.0' }, undefined)).toBe(true);
  });

  it('a row written on the installed version settles only what is in force: an orphan and an unreadable row stay owed', () => {
    const owed = ACCESS_ADJUSTMENT_CLASSES.filter((cls) =>
      isOwedAccessAdjustment({ ...finding(SET, 'a', 'x'), class: cls, basedOn: '4.1.0' }, '4.1.0'));
    expect([...owed].sort()).toEqual(['orphan_harmless', 'orphan_tightening_lost', 'unreadable']);
  });
});
