// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  createSecurityCatalogReader,
  type SecurityCatalogMetadataService,
  type SecurityCatalogPackageScopedRegistry,
  type SecurityCatalogRegistry,
} from './security-catalog.js';
import { isAuthzStoreUnavailableError } from './authz-store-unavailable.js';
import { closedPermissionSet, describePermissionSetAdjustment, isGuestDoorRequestedPermissionSet } from './permission-set-adjustment.js';

/**
 * [ADR-0168 D3.3, D4.7] The composition of an app's permission set with the
 * customer's `permission_extension`, at the catalog read: every cell kind,
 * `systemPermissions` add / remove, a cell the app later removes, an upgrade
 * that adds an object (S33), who writes, the unreadable row (the set grants
 * nothing and keeps what it denies), the composition cache (R5), and "list and resolve by name never
 * disagree". Over a stand-in registry carrying the package-scoped reads; the
 * same composition over a real engine is pinned in
 * `packages/plugins/plugin-security/src/permission-extension-authz.test.ts`.
 */

type Def = Record<string, unknown>;

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const OTHER = 'com.example.other';
const PLATFORM = 'com.objectstack.security';

interface Stand {
  sets: Def[];
  extensions?: Def[];
  listThrows?: boolean;
}

function stand(opts: Stand): SecurityCatalogRegistry & SecurityCatalogPackageScopedRegistry & { state: Stand } {
  const packages = [
    { manifest: { id: CRM, namespace: 'crm' } },
    { manifest: { id: PAIR, namespace: 'crm_custom', dependencies: { [CRM]: '^4.0.0' } } },
    { manifest: { id: OTHER, namespace: 'other' } },
    { manifest: { id: PLATFORM, namespace: 'sys' } },
  ];
  const state = opts;
  const byHolder = (name: string, pkg: string | null) => state.sets.find((s) => s.name === name && (s._packageId ?? null) === pkg);
  return {
    state,
    getItem: (type, name) => (type === 'permission' ? state.sets.find((s) => s.name === name) : undefined),
    listItems: (type) => {
      if (type === 'permission_extension' && state.listThrows) throw new Error('registry gone');
      return type === 'permission' ? state.sets : type === 'permission_extension' ? state.extensions ?? [] : [];
    },
    isPackageDisabled: () => false,
    packageScopedHoldersOf: (type, name) =>
      type === 'permission' ? state.sets.filter((s) => s.name === name && s._packageId).map((s) => s._packageId as string) : [],
    getPackageScopedItem: (type, name, pkg) => (type === 'permission' ? byHolder(name, pkg) : undefined),
    getEnvironmentScopedItem: (type, name) => (type === 'permission' ? byHolder(name, null) : undefined),
    getArtifactItem: () => undefined,
    getPackage: (id) => packages.find((p) => p.manifest.id === id) as never,
    getAllPackages: () => packages as never,
  };
}

const metadata: SecurityCatalogMetadataService = { get: async () => undefined, list: async () => [] };

const salesUser = (): Def => ({
  name: 'crm_sales_user',
  label: 'Sales User',
  _packageId: CRM,
  objects: {
    crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
    crm_lead: { allowRead: true, allowCreate: true, readScope: 'own' },
  },
  fields: { 'crm_account.revenue': { readable: true, editable: true } },
  systemPermissions: ['setup.access', 'crm.export_data'],
  tabPermissions: { crm_app: 'visible', crm_admin: 'hidden' },
  rowLevelSecurity: [{ name: 'own_leads', object: 'crm_lead', operation: 'select', using: 'owner_id == current_user.id' }],
});

const row = (body: Def, pkg = PAIR): Def => ({ name: 'crm_sales_user', extend: 'crm_sales_user', package: CRM, ...body, _packageId: pkg });

async function read(opts: Stand, name = 'crm_sales_user') {
  const registry = stand(opts);
  const catalog = createSecurityCatalogReader({ registry, metadata });
  return { registry, catalog, entry: await catalog.resolve('permission', name) };
}

describe('[ADR-0168 D3.3] the composed set — per cell, the extension where it names the cell, the app elsewhere', () => {
  it('no row: the app\'s definition, the very object, with no adjustment', async () => {
    const app = salesUser();
    const { entry } = await read({ sets: [app] });
    expect(entry!.definition).toBe(app);
    expect(entry!.adjustment).toBeUndefined();
  });

  it('S15: one object bit — every other cell of the set is the app\'s, and the address is unchanged', async () => {
    const app = salesUser();
    const { entry } = await read({ sets: [app], extensions: [row({ basedOn: '4.0.0', objects: { crm_account: { allowExport: false } } })] });
    const d = entry!.definition as any;
    expect(d.objects.crm_account).toEqual({ allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: false });
    expect(d.objects.crm_lead).toEqual(app.objects && (app.objects as any).crm_lead);
    expect(d.systemPermissions).toEqual(['setup.access', 'crm.export_data']);
    expect(d.rowLevelSecurity).toBe(app.rowLevelSecurity);
    expect([entry!.packageId, entry!.name, d._packageId]).toEqual([CRM, 'crm_sales_user', CRM]);
    expect(entry!.adjustment).toMatchObject({ status: 'adjusted', packageId: PAIR, original: app });
    // The app's own object is never mutated.
    expect((app.objects as any).crm_account.allowExport).toBe(true);
  });

  it('every cell kind: a new object (S17), a record scope (S18), field cells (S16), feature add / remove (S19), a tab (S28)', async () => {
    const { entry } = await read({
      sets: [salesUser()],
      extensions: [row({
        objects: { showcase_project: { allowRead: true }, crm_lead: { readScope: 'org' } },
        fields: { 'crm_account.revenue': { readable: false, editable: false }, 'crm_lead.score': { readable: false } },
        systemPermissions: { add: ['crm.mass_update'], remove: ['setup.access', 'never_had_it'] },
        tabPermissions: { crm_app: 'hidden', crm_reports: 'visible' },
      })],
    });
    const d = entry!.definition as any;
    expect(d.objects.showcase_project).toEqual({ allowRead: true });
    expect(d.objects.crm_lead).toEqual({ allowRead: true, allowCreate: true, readScope: 'org' });
    expect(d.fields).toEqual({ 'crm_account.revenue': { readable: false, editable: false }, 'crm_lead.score': { readable: false } });
    expect(d.systemPermissions).toEqual(['crm.export_data', 'crm.mass_update']);
    expect(d.tabPermissions).toEqual({ crm_app: 'hidden', crm_admin: 'hidden', crm_reports: 'visible' });
  });

  it('a cell the app later removes: the customer\'s cell still stands on its own entry', async () => {
    const app = salesUser();
    delete (app.objects as any).crm_lead;
    const { entry } = await read({ sets: [app], extensions: [row({ objects: { crm_lead: { allowExport: false } } })] });
    expect((entry!.definition as any).objects.crm_lead).toEqual({ allowExport: false });
  });

  it('S33 / S36: an upgraded app definition that adds an object is in force, the patched cell unchanged, the row untouched', async () => {
    const ext = row({ objects: { crm_account: { allowExport: false } } });
    const registry = stand({ sets: [salesUser()], extensions: [ext] });
    const catalog = createSecurityCatalogReader({ registry, metadata });
    const before = await catalog.resolve('permission', 'crm_sales_user');
    const v5 = salesUser();
    (v5.objects as any).crm_quote = { allowRead: true, allowCreate: true };
    (v5.objects as any).crm_account.allowExport = false; // the vendor tightens…
    registry.state.sets = [v5];
    const after = await catalog.resolve('permission', 'crm_sales_user');
    expect((after!.definition as any).objects.crm_quote).toEqual({ allowRead: true, allowCreate: true });
    expect((after!.definition as any).objects.crm_account.allowExport).toBe(false);
    const v6 = salesUser(); // …then widens again: the customer's deny still holds.
    registry.state.sets = [v6];
    expect(((await catalog.resolve('permission', 'crm_sales_user'))!.definition as any).objects.crm_account.allowExport).toBe(false);
    expect(before!.definition).not.toBe(after!.definition);
    expect(ext).toEqual(row({ objects: { crm_account: { allowExport: false } } }));
  });

  it('R5: cached by the identity of (app definition, extension row) — the same pair answers the same object, a new row composes afresh', async () => {
    const registry = stand({ sets: [salesUser()], extensions: [row({ objects: { crm_account: { allowExport: false } } })] });
    const catalog = createSecurityCatalogReader({ registry, metadata });
    const a = await catalog.resolve('permission', 'crm_sales_user');
    const b = await catalog.resolve('permission', 'crm_sales_user');
    expect(a!.definition).toBe(b!.definition);
    registry.state.extensions = [row({ objects: { crm_account: { allowExport: true, allowDelete: true } } })];
    const c = await catalog.resolve('permission', 'crm_sales_user');
    expect((c!.definition as any).objects.crm_account).toMatchObject({ allowExport: true, allowDelete: true });
    registry.state.extensions = [];
    const d = await catalog.resolve('permission', 'crm_sales_user');
    expect(d!.adjustment).toBeUndefined();
  });

  it('list and resolve by name never disagree', async () => {
    const { catalog, entry } = await read({ sets: [salesUser()], extensions: [row({ objects: { crm_account: { allowExport: false } } })] });
    const listed = (await catalog.list('permission')).find((e) => e.name === 'crm_sales_user');
    expect(listed!.definition).toBe(entry!.definition);
    expect(listed!.adjustment?.status).toBe('adjusted');
  });
});

describe('[ADR-0168 D3] who writes — and the sets no difference may target', () => {
  it('a row another package wrote is skipped: the app\'s set is served, and the finding names it', async () => {
    const app = salesUser();
    const { catalog, entry } = await read({ sets: [app], extensions: [row({ objects: { crm_account: { allowExport: false } } }, OTHER)] });
    expect(entry!.definition).toBe(app);
    expect(catalog.permissionExtensionFindings!()).toEqual([
      expect.objectContaining({ permissionSet: 'crm_sales_user', packageId: OTHER, status: 'skipped' }),
    ]);
  });

  it('a platform set is never adjusted: a row aimed at one closes nothing', async () => {
    const platform: Def = { name: 'member_default', _packageId: PLATFORM, objects: { sys_user: { allowRead: true } } };
    const { catalog, entry } = await read({
      sets: [platform],
      extensions: [{ name: 'member_default', extend: 'member_default', package: PLATFORM, objects: { sys_user: { allowRead: false } }, _packageId: `${PLATFORM}.custom` }],
    }, 'member_default');
    expect(entry!.definition).toBe(platform);
    expect(catalog.permissionExtensionFindings!()[0]).toMatchObject({ status: 'skipped' });
  });

  it('an environment set is never adjusted', async () => {
    const env: Def = { name: 'crm_sales_user', objects: { crm_account: { allowRead: true } } };
    const { entry } = await read({ sets: [env], extensions: [row({ objects: { crm_account: { allowRead: false } } })] });
    expect(entry!.definition).toBe(env);
  });

  it('a row of a set the app no longer ships is an orphan, named and closing nothing', async () => {
    const { catalog } = await read({ sets: [salesUser()], extensions: [{ ...row({ objects: { x: { allowRead: false } } }), name: 'crm_gone', extend: 'crm_gone' }] });
    expect(catalog.permissionExtensionFindings!()).toEqual([expect.objectContaining({ permissionSet: 'crm_gone', status: 'orphan' })]);
  });
});

describe('[ADR-0168 D4.7] an unreadable row — the set grants NOTHING, never the app\'s value', () => {
  const unreadable: Array<[string, Def]> = [
    ['an unknown cell name', row({ objects: { crm_account: { allowExprot: false } } })],
    ['a key the shape does not carry', row({ objects: { crm_account: { allowExport: false } }, isDefault: true })],
    ['a body that is not an object', { name: 'crm_sales_user', _unreadableBody: true, _packageId: PAIR }],
    ['a row naming another package', row({ package: OTHER, objects: { crm_account: { allowExport: false } } })],
    ['a row whose `extend` is not its address', row({ extend: 'crm_other', objects: { crm_account: { allowExport: false } } })],
    ['a composed result that contradicts itself (edit without read)', row({ objects: { crm_account: { allowRead: false } } })],
  ];

  it.each(unreadable)('%s: the set lists and resolves closed, with the reason, and the finding names it', async (_label, ext) => {
    const app = salesUser();
    const { catalog, entry } = await read({ sets: [app], extensions: [ext] });
    const d = entry!.definition as any;
    // No row here carries `fields`, so every field the app's set names is closed; its hidden tab stays hidden.
    expect(d).toEqual({
      name: 'crm_sales_user', label: 'Sales User', _packageId: CRM, objects: {}, rowLevelSecurity: app.rowLevelSecurity,
      fields: { 'crm_account.revenue': { readable: false, editable: false } },
      tabPermissions: { crm_admin: 'hidden' },
    });
    expect(d.systemPermissions).toBeUndefined();
    // The closed set keeps the app's row policies.
    expect(d.rowLevelSecurity).toBe(app.rowLevelSecurity);
    expect(entry!.adjustment).toMatchObject({ status: 'unreadable', packageId: PAIR, original: app });
    expect(entry!.adjustment!.reason).toEqual(expect.any(String));
    const listed = (await catalog.list('permission')).find((e) => e.name === 'crm_sales_user');
    expect(listed!.definition).toBe(entry!.definition);
    expect(catalog.permissionExtensionFindings!()).toEqual([
      expect.objectContaining({ permissionSet: 'crm_sales_user', packageId: PAIR, status: 'unreadable' }),
    ]);
  });

  describe('the fields it keeps closed', () => {
    const CLOSED = { readable: false, editable: false };
    const app: Def = {
      name: 's',
      fields: {
        'o.open': { readable: true, editable: true },
        'o.hidden': { readable: false },
        'o.locked': { readable: true, editable: false },
        'o.locked_by_default': {},
        'o.conditioned': { readable: true, editable: true, when: "record.stage == 'open'" },
        'o.malformed': 'yes',
      },
    };
    const denied = ['o.conditioned', 'o.hidden', 'o.locked', 'o.locked_by_default', 'o.malformed'];
    const closedOf = (ext?: Def) => {
      const fields = closedPermissionSet(app, ext).fields as Def;
      for (const [key, value] of Object.entries(fields)) expect(value, key).toEqual(CLOSED);
      return Object.keys(fields).sort();
    };

    it('names read (`fields` is a record): what the app hides or locks, and every name the row carries', () => {
      expect(closedOf({ fields: {} })).toEqual(denied);
      expect(closedOf({ fields: { 'o.customer': 'not cells', 'o.other': null } })).toEqual([...denied, 'o.customer', 'o.other'].sort());
      expect(closedOf({ _unreadableBody: true, _unreadableFields: ['o.customer', 7] })).toEqual([...denied, 'o.customer'].sort());
    });

    it('names not read: every field the app\'s set names', () => {
      const every = [...denied, 'o.open'].sort();
      for (const ext of [undefined, {}, { fields: null }, { fields: ['o.customer'] }, { fields: 'o.customer' }, { _unreadableBody: true }]) {
        expect(closedOf(ext), JSON.stringify(ext)).toEqual(every);
      }
    });

    it('the tabs it keeps hidden: the app\'s hidden tabs, and every tab the row names when its `tabPermissions` is a record', () => {
      const tabbed: Def = { name: 's', tabPermissions: { app_hidden: 'hidden', app_shown: 'visible' } };
      const hiddenOf = (ext?: Def) => {
        const tabs = closedPermissionSet(tabbed, ext).tabPermissions as Def;
        expect(Object.values(tabs).every((v) => v === 'hidden')).toBe(true);
        return Object.keys(tabs).sort();
      };
      expect(hiddenOf({ tabPermissions: { app_shown: 'hidden', other: 7 } })).toEqual(['app_hidden', 'app_shown', 'other']);
      expect(hiddenOf({ _unreadableBody: true, _unreadableTabs: ['app_shown', 7] })).toEqual(['app_hidden', 'app_shown']);
      for (const ext of [undefined, {}, { tabPermissions: {} }, { tabPermissions: null }, { tabPermissions: ['app_shown'] }, { _unreadableBody: true }]) {
        expect(hiddenOf(ext), JSON.stringify(ext)).toEqual(['app_hidden']);
      }
    });

    it('a set that denies nothing gets no `fields` and no `tabPermissions`', () => {
      expect(closedPermissionSet({ name: 's', objects: { o: { allowRead: true } }, tabPermissions: { a: 'visible', b: 'default_off' } }))
        .toEqual({ name: 's', objects: {} });
    });
  });

  it('a registry that cannot be read is an outage, never "no difference"', async () => {
    const registry = stand({ sets: [salesUser()], listThrows: true });
    const catalog = createSecurityCatalogReader({ registry, metadata });
    const failure = await catalog.resolve('permission', 'crm_sales_user').catch((e: unknown) => e);
    expect(isAuthzStoreUnavailableError(failure)).toBe(true);
  });
});

describe('[#41797 S38] the guest-door predicate exported for the floor check', () => {
  it('recognises the set the public form doors request by name, and nothing else', () => {
    expect(isGuestDoorRequestedPermissionSet('guest_portal')).toBe(true);
    for (const other of ['crm_sales_user', 'member_default', 'crm_guest_portal', '', undefined, 3]) {
      expect(isGuestDoorRequestedPermissionSet(other), String(other)).toBe(false);
    }
  });
});

describe('[ADR-0168 D3.3 scope 5] the set described for Setup — the set in force, each cell with its source and the app value', () => {
  it('none: the app\'s set, no cells', async () => {
    const { entry } = await read({ sets: [salesUser()] });
    expect(describePermissionSetAdjustment(entry)).toEqual({ status: 'none', adjusted: false, cells: [] });
  });

  it('adjusted: app / adjusted / added per cell, the app value beside each adjusted one', async () => {
    const { entry } = await read({
      sets: [salesUser()],
      extensions: [row({
        objects: { crm_account: { allowExport: false }, showcase_project: { allowRead: true } },
        fields: { 'crm_account.revenue': { editable: false } },
        systemPermissions: { add: ['crm.mass_email'], remove: ['setup.access'] },
        tabPermissions: { crm_admin: 'visible', crm_reports: 'default_on' },
      })],
    });
    const d = describePermissionSetAdjustment(entry);
    expect([d.status, d.adjusted, d.packageId]).toEqual(['adjusted', true, PAIR]);
    const cell = (kind: string, target: string, c?: string) => d.cells.find((x) => x.kind === kind && x.target === target && x.cell === c);
    expect(cell('object', 'crm_account', 'allowExport')).toEqual({ kind: 'object', target: 'crm_account', cell: 'allowExport', value: false, source: 'adjusted', appValue: true });
    expect(cell('object', 'crm_account', 'allowEdit')).toEqual({ kind: 'object', target: 'crm_account', cell: 'allowEdit', value: true, source: 'app' });
    expect(cell('object', 'showcase_project', 'allowRead')).toMatchObject({ value: true, source: 'added' });
    expect(cell('object', 'showcase_project', 'allowRead')).not.toHaveProperty('appValue');
    expect(cell('field', 'crm_account.revenue', 'editable')).toMatchObject({ value: false, source: 'adjusted', appValue: true });
    expect(cell('field', 'crm_account.revenue', 'readable')).toMatchObject({ value: true, source: 'app' });
    expect(cell('systemPermission', 'setup.access')).toMatchObject({ value: false, source: 'adjusted', appValue: true });
    expect(cell('systemPermission', 'crm.export_data')).toMatchObject({ value: true, source: 'app' });
    expect(cell('systemPermission', 'crm.mass_email')).toMatchObject({ value: true, source: 'added' });
    expect(cell('tab', 'crm_admin')).toMatchObject({ value: 'visible', source: 'adjusted', appValue: 'hidden' });
    expect(cell('tab', 'crm_reports')).toMatchObject({ value: 'default_on', source: 'added' });
    expect(cell('tab', 'crm_app')).toMatchObject({ value: 'visible', source: 'app' });
    expect(d.composed!.systemPermissions).toEqual(['crm.export_data', 'crm.mass_email']);
    expect(d.composed!.objects.crm_account.allowExport).toBe(false);
  });

  it('unreadable: the reason and pair named, nothing composed, no cells', async () => {
    const { entry } = await read({ sets: [salesUser()], extensions: [row({ objects: { crm_account: { allowTeleport: true } } })] });
    const d = describePermissionSetAdjustment(entry);
    expect(d).toMatchObject({ status: 'unreadable', adjusted: true, packageId: PAIR, composed: { objects: {} }, cells: [] });
    expect(d.reason).toContain('allowTeleport');
  });
});
