// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] Acceptance 8 of the permission-set adjustment door (#41798):
 * S15 saved the way the door saves it, with no hand-placed row.
 *
 * The door (`packages/runtime/src/domains/permission-set-adjustment.ts`) takes
 * the set as edited, whole, works out the differing cells against the app's
 * own item (`derivePermissionSetAdjustment`, `@objectstack/core`) and writes
 * the row through the protocol's `writePermissionSetAdjustment` (a draft save,
 * then a publish carrying the change note, or the delete), the one write of
 * the row the item doors let through. This file runs that same derivation and
 * that same write over the real protocol and the real `ObjectQL` engine
 * (an in-memory driver), with the app shaped as the #41797 enforcement suite
 * ships it (`plugins/plugin-security/src/permission-extension-authz.test.ts`).
 *
 * ## What this file pins
 *
 *  - the row the door derives for S15 is byte-equal to the S15 row that suite
 *    places by hand and pins at every enforcing surface (query, export, the
 *    per-object map, explain), so its acceptance 1 holds for the door's row;
 *  - saved through the item doors, the catalog serves the composed set: the
 *    account export off, every other cell as the app ships it;
 *  - the edited set sent back as the app ships it derives no cells, and the
 *    row is deleted: the app's own set is served again.
 *
 * Test-path resolution: the protocol is `@objectstack/metadata-protocol`'s
 * `dist/` and the derivation `@objectstack/core`'s `dist/`, so a change there is
 * read here after that package is rebuilt.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { createSecurityCatalogReader, derivePermissionSetAdjustment } from '@objectstack/core';
import { ObjectQL } from './engine.js';

const sysMetadataObject: ServiceObject = {
  name: 'sys_metadata', label: 'System Metadata',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const },
    type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
    name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
    organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
    package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
    bundle_member: { name: 'bundle_member', label: 'Bundle Member', type: 'text' as const, maxLength: 100 },
    metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
    draft_changes: { name: 'draft_changes', label: 'Draft Changes', type: 'textarea' as const },
    checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
    state: { name: 'state', label: 'State', type: 'text' as const },
    version: { name: 'version', label: 'Version', type: 'number' as const },
    created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
    updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
  },
};

function makeMemoryDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => { let s = stores.get(o); if (!s) { s = new Map(); stores.set(o, s); } return s; };
  let nextId = 0;
  const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and' && Array.isArray(v)) { if (!v.every((w: any) => matchesWhere(row, w))) return false; continue; }
      if (k === '$or' && Array.isArray(v)) { if (!v.some((w: any) => matchesWhere(row, w))) return false; continue; }
      if (k.startsWith('$')) continue;
      const rowVal = row[k];
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) { if (!(v as any).$in.includes(rowVal === undefined ? null : rowVal)) return false; continue; }
      const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
      if ((rowVal === undefined ? null : rowVal) !== (expected === undefined ? null : expected)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { const rows = Array.from(storeFor(o).values()).filter((r) => matchesWhere(r, ast?.where)); return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows; },
    async findOne(o: string, ast: any) { for (const r of storeFor(o).values()) if (matchesWhere(r, ast?.where)) return r; return null; },
    async create(o: string, data: Record<string, unknown>) { nextId += 1; const id = (data.id as string) ?? `r_${nextId}`; const row = { ...data, id }; storeFor(o).set(id, row); return row; },
    async update(o: string, id: string, data: Record<string, unknown>) { const s = storeFor(o); const cur = s.get(id); if (!cur) throw new Error(`not found ${o}/${id}`); const u = { ...cur, ...data, id }; s.set(id, u); return u; },
    async upsert(o: string, data: Record<string, unknown>) { const id = data.id as string | undefined; if (id && storeFor(o).has(id)) return this.update(o, id, data); return this.create(o, data); },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async bulkCreate(o: string, rows: Record<string, unknown>[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, stores };
}

const CRM = 'com.example.crm';
const PAIR = `${CRM}.custom`;
const SET = 'crm_sales_user';
const TYPE = 'permission_extension';

/** `crm_sales_user` as the #41797 enforcement suite ships it. */
const ACCOUNT = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };
const crmApp = () => ({
  id: CRM, name: CRM, version: '4.0.0', namespace: 'crm', type: 'app',
  objects: [{ name: 'crm_account', label: 'crm_account', fields: { name: { name: 'name', type: 'text' } } }],
  permissions: [{ name: SET, label: 'CRM sales user', objects: { crm_account: ACCOUNT } }],
  positions: [{ name: 'crm_sales_rep', label: 'crm_sales_rep', permissionSets: [SET] }],
});
/** The S15 row that suite places by hand (`S15`, its acceptance 1). */
const HAND_PLACED_S15 = { extend: SET, package: CRM, basedOn: '4.0.0', objects: { crm_account: { allowExport: false } } };

async function boot() {
  const engine = new ObjectQL();
  const { driver, stores } = makeMemoryDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(sysMetadataObject, 'test-package');
  for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
  (engine.registry as { logLevel?: string }).logLevel = 'silent';
  engine.registerApp(crmApp() as any);
  const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
  await (protocol as any).installPackage({ manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [CRM]: '^4' } } });
  const catalog = () => createSecurityCatalogReader({ registry: engine.registry as any, metadata: { get: async () => undefined, list: async () => [] } as any });
  return { engine, registry: engine.registry as any, protocol: protocol as any, stores, catalog };
}

const savedWritable = process.env.OS_METADATA_WRITABLE;
beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes(); });
afterEach(() => {
  if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE; else process.env.OS_METADATA_WRITABLE = savedWritable;
  ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes();
});

/** What the door does with an edited set: derive against the app's own item and the set in force, then write. */
async function adjust(rig: Awaited<ReturnType<typeof boot>>, edited: Record<string, unknown>, note: string) {
  const entry = await rig.catalog().resolve('permission', SET);
  const app = rig.registry.getArtifactItem('permission', SET, CRM);
  const derived = derivePermissionSetAdjustment({ name: SET, app, inForce: entry!.definition, edited });
  if (!derived.ok) throw new Error(`refused: ${derived.refusal.message}`);
  const { cells, empty } = derived.derivation;
  // The door's one write of the row, pinned to the active row it read.
  let parentVersion: string | null = null;
  try {
    const read = await rig.protocol.getMetaItem({ type: TYPE, name: SET, packageId: PAIR });
    parentVersion = read?.item && typeof read?.version === 'string' ? read.version : null;
  } catch { /* no row yet */ }
  const row = empty ? null : { extend: SET, package: CRM, basedOn: '4.0.0', ...cells };
  await rig.protocol.writePermissionSetAdjustment({ name: SET, packageId: PAIR, item: row, parentVersion, note, actor: 'usr_admin' });
  return row;
}

const activeBodies = (stores: Map<string, Map<string, Record<string, unknown>>>) =>
  Array.from(stores.get('sys_metadata')?.values() ?? [])
    .filter((r) => r.type === TYPE && r.package_id === PAIR && r.state === 'active')
    .map((r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata));

describe('[ADR-0168 D3.3] acceptance 8: S15 saved through the door\'s derivation and item doors, no hand-placed row', () => {
  it('the derived row is the row #41797 pins at every enforcing surface, and the catalog serves the export off', async () => {
    const rig = await boot();
    const edited = { objects: { crm_account: { ...ACCOUNT, allowExport: false } } };
    const row = await adjust(rig, edited, 'Sales may not take the account list home');
    expect(row).toEqual(HAND_PLACED_S15);
    expect(activeBodies(rig.stores)).toEqual([HAND_PLACED_S15]);

    const served = await rig.catalog().resolve('permission', SET);
    expect(served?.adjustment?.status).toBe('adjusted');
    expect((served?.definition as any)?.objects?.crm_account).toEqual({ ...ACCOUNT, allowExport: false });
  });

  it('the set sent back as the app ships it derives nothing, the row is deleted and the app\'s own set is served', async () => {
    const rig = await boot();
    await adjust(rig, { objects: { crm_account: { ...ACCOUNT, allowExport: false } } }, 'S15');
    expect(await adjust(rig, { objects: { crm_account: { ...ACCOUNT } } }, 'restore all')).toBeNull();
    expect(activeBodies(rig.stores)).toEqual([]);
    const served = await rig.catalog().resolve('permission', SET);
    expect(served?.adjustment?.status ?? 'none').toBe('none');
    expect((served?.definition as any)?.objects?.crm_account).toEqual(ACCOUNT);
  });
});

describe('[#42847] the write refuses a grant it adds on an object nothing defines, and only one it adds', () => {
  const withGone = (account: Record<string, unknown>) => ({ objects: { crm_account: account, crm_gone: { allowRead: true } } });

  it('refuses the added grant 422 INVALID_METADATA at its path, and stores nothing', async () => {
    const rig = await boot();
    await expect(adjust(rig, withGone(ACCOUNT), 'a typo')).rejects.toMatchObject({
      status: 422, code: 'INVALID_METADATA', issues: [expect.objectContaining({ path: 'objects.crm_gone' })],
    });
    expect(activeBodies(rig.stores)).toEqual([]);
  });

  it('keeps a grant the stored adjustment already carries, though its object has gone since', async () => {
    const rig = await boot();
    rig.registry.registerObject({ name: 'crm_gone', label: 'Gone', fields: {} }, CRM);
    await adjust(rig, withGone(ACCOUNT), 'while the object is there');
    rig.registry.unregisterObject('crm_gone', { force: true });
    expect(rig.registry.getObject('crm_gone'), 'precondition: the object is gone').toBeUndefined();

    await adjust(rig, withGone({ ...ACCOUNT, allowExport: false }), 'another cell of the same set');
    expect(activeBodies(rig.stores)[0]?.objects).toEqual({ crm_account: { allowExport: false }, crm_gone: { allowRead: true } });
  });
});
