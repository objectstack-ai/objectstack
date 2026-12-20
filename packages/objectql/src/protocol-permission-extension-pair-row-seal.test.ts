// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3 / D4.7, ADR-0131 D6] A `permission_extension` row of an
 * app's paired `.custom` package is environment authoring, not managed
 * content, and only the Setup door writes it: its write is the protocol's
 * `writePermissionSetAdjustment`, which saves, saves again and deletes the
 * pair's row through the item doors. Every other write of a changed row is
 * refused at those doors and pointed to Setup
 * (`protocol-permission-set-adjustment-judge.ts`). Through the real protocol
 * over the real `ObjectQL` engine (its `SchemaRegistry`) and an in-memory
 * driver.
 *
 * Every sync registers a stored `permission_extension` row as a registry item
 * of its type, under the set's name, stamped with the pair that wrote it
 * (`registerStoredPermissionExtension`), and marks it `_storedRow: true`; a
 * holder so marked ships nothing (`isArtifactBacked`).
 *
 * ## What this file pins
 *
 *  - the Setup write's save, save again and delete of the pair's row all
 *    succeed; the registration is marked a stored row; after the delete the
 *    catalog serves the app's own set again. The read between them answers
 *    `lock: 'full'` (`editable: false`, `deletable: false`) with Setup as the
 *    reason, the doors' answer to any other writer: a generic save of a
 *    changed body and a generic delete are refused, a save of the row
 *    unchanged writes nothing new and passes.
 *  - the item doors judge the body composed with the app's set: a body whose
 *    composition fails the set's own shape check (`allowRead: false` where the
 *    app's entry carries `allowEdit: true`) is refused `VALIDATION_ERROR` /
 *    400 with the shape check's sentence at the save (the Setup write's
 *    included), the publish and the restore, nothing written; a body whose
 *    composition holds still saves through the Setup write.
 *
 * Test-path resolution: the protocol is `@objectstack/metadata-protocol`'s
 * `dist/`, so a change there is read here after that package is rebuilt.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { createSecurityCatalogReader } from '@objectstack/core';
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

/** The app's set: the account read and exported, not edited (v1); v2 lets the set edit accounts too. */
const salesUser = (account: Record<string, boolean>) => ({ name: SET, label: 'Sales User', objects: { crm_account: account } });
const V1 = { allowRead: true, allowExport: true };
const V2 = { allowRead: true, allowEdit: true, allowExport: true };
const crmApp = (account: Record<string, boolean>, version = '1.0.0') => ({
  id: CRM, name: 'crm', version, namespace: 'crm', type: 'app',
  objects: [{ name: 'crm_account', label: 'Account', fields: { name: { name: 'name', label: 'Name', type: 'text' } } }],
  permissions: [salesUser(account)],
});

async function boot(account: Record<string, boolean> = V1) {
  const engine = new ObjectQL();
  const { driver, stores } = makeMemoryDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(sysMetadataObject, 'test-package');
  for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
  engine.registerApp(crmApp(account) as any);
  const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
  await (protocol as any).installPackage({ manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [CRM]: '^1' } } });
  return { engine, registry: engine.registry as any, protocol: protocol as any, stores };
}

const savedWritable = process.env.OS_METADATA_WRITABLE;
beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes(); });
afterEach(() => {
  if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE; else process.env.OS_METADATA_WRITABLE = savedWritable;
  ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes();
});

async function outcome(fn: () => Promise<unknown>) {
  try {
    await fn();
    return { ok: true as const };
  } catch (e: any) {
    return { ok: false as const, code: e?.code, status: e?.status, message: String(e?.message ?? '') };
  }
}
const verdict = (o: Awaited<ReturnType<typeof outcome>>) => (o.ok ? { ok: true } : { ok: false, code: o.code, status: o.status });

/** S15: the account export taken away. */
const S15 = { extend: SET, package: CRM, objects: { crm_account: { allowExport: false } } };
/** The account read taken away: composes clean over v1, and over v2 leaves edit without read. */
const NO_READ = { extend: SET, package: CRM, objects: { crm_account: { allowRead: false } } };
/** The shape check's own sentence for that entry (`ObjectPermissionSchema`). */
const SHAPE_SENTENCE = 'allowEdit: true is refused without read on the same object';

const save = (protocol: any, item: Record<string, unknown>, mode?: 'draft') =>
  protocol.saveMetaItem({ type: TYPE, name: SET, packageId: PAIR, item, ...(mode ? { mode } : {}) });
/** The Setup door's write of the row (`null`: delete), pinned to the active row as the door pins it. */
const setupWrite = async (protocol: any, item: Record<string, unknown> | null) => {
  let parentVersion: string | null = null;
  try {
    const read = await protocol.getMetaItem({ type: TYPE, name: SET, packageId: PAIR });
    parentVersion = read?.item && typeof read?.version === 'string' ? read.version : null;
  } catch { /* no row yet */ }
  return protocol.writePermissionSetAdjustment({ name: SET, packageId: PAIR, item, parentVersion, note: 'pin' });
};
const lockOf = async (protocol: any) => {
  const read = await protocol.getMetaItem({ type: TYPE, name: SET, packageId: PAIR });
  return { lock: read?.lock, editable: read?.editable, deletable: read?.deletable, setupReason: String(read?.lockReason ?? '').includes('Setup → Permission sets') };
};
const activeRows = (stores: Map<string, Map<string, Record<string, unknown>>>) =>
  Array.from(stores.get('sys_metadata')?.values() ?? []).filter((r) => r.type === TYPE && r.package_id === PAIR && r.state === 'active');
const storedBodies = (stores: Map<string, Map<string, Record<string, unknown>>>) =>
  activeRows(stores).map((r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata));
const catalogRead = async (engine: ObjectQL) => {
  const catalog = createSecurityCatalogReader({ registry: engine.registry as any, metadata: { get: async () => undefined, list: async () => [] } as any });
  const entry = await catalog.resolve('permission', SET);
  return { adjustment: entry?.adjustment?.status ?? 'none', account: (entry?.definition as any)?.objects?.crm_account };
};
const registrations = (registry: any) =>
  (registry.listItems(TYPE) as any[]).filter((i) => i?.name === SET).map((i) => ({ packageId: i._packageId, storedRow: i._storedRow === true }));
const SETUP_ONLY = { lock: 'full', editable: false, deletable: false, setupReason: true };
/** The generic doors' refusal of a changed row: the envelope and the pointer to Setup. */
const refusedToSetup = (o: Awaited<ReturnType<typeof outcome>>) => {
  expect(verdict(o)).toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
  expect((o as { message: string }).message).toContain('Only Setup → Permission sets adjusts an app\'s set');
};

describe('a pair\'s `permission_extension` row is written by the Setup write alone', () => {
  it('save, save again, delete: each succeeds, the read answers Setup-only, and the delete restores the app\'s set', async () => {
    const { engine, registry, protocol, stores } = await boot();
    expect(await catalogRead(engine), 'precondition: the app\'s own set').toEqual({ adjustment: 'none', account: V1 });

    expect(verdict(await outcome(() => setupWrite(protocol, S15))), 'first save').toEqual({ ok: true });
    expect(registrations(registry), 'the registration is marked a stored row').toEqual([{ packageId: PAIR, storedRow: true }]);
    expect(await catalogRead(engine), 'the adjustment is composed').toEqual({ adjustment: 'adjusted', account: { ...V1, allowExport: false } });
    expect(await lockOf(protocol), 'the saved row reads Setup-only').toEqual(SETUP_ONLY);

    // The generic doors: the row unchanged passes, a change and a delete are refused.
    expect(verdict(await outcome(() => save(protocol, S15))), 'generic save, identical').toEqual({ ok: true });
    refusedToSetup(await outcome(() => save(protocol, NO_READ)));
    refusedToSetup(await outcome(() => protocol.deleteMetaItem({ type: TYPE, name: SET, packageId: PAIR })));
    expect(storedBodies(stores)).toEqual([expect.objectContaining({ objects: S15.objects })]);

    expect(verdict(await outcome(() => setupWrite(protocol, NO_READ))), 'second save, changed').toEqual({ ok: true });
    expect(await catalogRead(engine)).toEqual({ adjustment: 'adjusted', account: { ...V1, allowRead: false } });
    expect(await lockOf(protocol)).toEqual(SETUP_ONLY);

    expect(verdict(await outcome(() => setupWrite(protocol, null))), 'delete').toEqual({ ok: true });
    expect(activeRows(stores), 'no row is left').toEqual([]);
    expect(await catalogRead(engine), 'the app\'s own set is served again').toEqual({ adjustment: 'none', account: V1 });
  });
});

describe('the item doors judge the body composed with the app\'s set', () => {
  const refusedWithTheShapeSentence = (o: Awaited<ReturnType<typeof outcome>>) => {
    expect(verdict(o)).toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
    expect((o as { message: string }).message).toContain(SHAPE_SENTENCE);
  };

  it('save: a body whose composition fails the set\'s shape check is refused, the Setup write with the shape sentence, nothing stored', async () => {
    const { engine, protocol, stores } = await boot(V2);
    // The generic save hears the Setup sentence first: only Setup writes the row at all.
    refusedToSetup(await outcome(() => save(protocol, NO_READ)));
    refusedWithTheShapeSentence(await outcome(() => setupWrite(protocol, NO_READ)));
    expect(activeRows(stores)).toEqual([]);
    expect(await catalogRead(engine)).toEqual({ adjustment: 'none', account: V2 });
  });

  it('save: a body whose composition holds still saves through the Setup write (control)', async () => {
    const { engine, protocol } = await boot(V2);
    const noReadNoEdit = { ...NO_READ, objects: { crm_account: { allowRead: false, allowEdit: false } } };
    expect(verdict(await outcome(() => setupWrite(protocol, noReadNoEdit)))).toEqual({ ok: true });
    expect(await catalogRead(engine)).toEqual({ adjustment: 'adjusted', account: { ...V2, allowRead: false, allowEdit: false } });
  });

  it('publish: a draft equal to the published row is refused at publish once the set it composes with fails the check', async () => {
    const { engine, protocol, stores } = await boot(V1);
    expect(verdict(await outcome(() => setupWrite(protocol, NO_READ))), 'the row composes clean over v1').toEqual({ ok: true });
    expect(verdict(await outcome(() => save(protocol, NO_READ, 'draft'))), 'a draft that changes nothing is stored').toEqual({ ok: true });
    engine.registerApp(crmApp(V2, '1.1.0') as any);
    refusedWithTheShapeSentence(await outcome(() => protocol.publishMetaItem({ type: TYPE, name: SET, packageId: PAIR })));
    expect(storedBodies(stores), 'the published row is unchanged').toEqual([expect.objectContaining({ objects: NO_READ.objects })]);
  });

  it('restore: a version saved over the app\'s set is refused to Setup once the set it composes with fails the check', async () => {
    const { engine, protocol, stores } = await boot(V1);
    expect(verdict(await outcome(() => setupWrite(protocol, NO_READ))), 'v1 composes clean').toEqual({ ok: true });
    expect(verdict(await outcome(() => setupWrite(protocol, S15))), 'v2').toEqual({ ok: true });
    const events = (await protocol.historyMetaItem({ type: TYPE, name: SET })).events as Array<{ version: number }>;
    const first = Math.min(...events.map((e) => e.version));
    engine.registerApp(crmApp(V2, '1.1.0') as any);
    // The version changes the row, so the Setup sentence answers before the shape check.
    refusedToSetup(await outcome(() => protocol.rollbackMetaItem({ type: TYPE, name: SET, toVersion: first })));
    expect(storedBodies(stores), 'the stored row is unchanged').toEqual([expect.objectContaining({ objects: S15.objects })]);
  });

  it('restore: the same rollback while the set it composes with holds is refused too, pointed to Setup', async () => {
    const { engine, protocol, stores } = await boot(V1);
    expect(verdict(await outcome(() => setupWrite(protocol, NO_READ)))).toEqual({ ok: true });
    expect(verdict(await outcome(() => setupWrite(protocol, S15)))).toEqual({ ok: true });
    const events = (await protocol.historyMetaItem({ type: TYPE, name: SET })).events as Array<{ version: number }>;
    const first = Math.min(...events.map((e) => e.version));
    refusedToSetup(await outcome(() => protocol.rollbackMetaItem({ type: TYPE, name: SET, toVersion: first })));
    expect(storedBodies(stores)).toEqual([expect.objectContaining({ objects: S15.objects })]);
    expect(await catalogRead(engine)).toEqual({ adjustment: 'adjusted', account: { ...V1, allowExport: false } });
  });
});
