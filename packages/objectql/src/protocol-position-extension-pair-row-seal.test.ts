// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2 / D4, ADR-0131 D6] A `position_extension` row of an app's
 * paired `.custom` package is environment authoring, not managed content: the
 * Setup door's write (`writePositionAdjustment`) saves it, saves it again and
 * deletes it through the item doors, as an `object_extension` row of the same
 * pair is saved through them. Since ADR-0168 D3.2's Setup-only rule, no other
 * write changes the row (`protocol-position-adjustment-judge.ts`), and the
 * read answers it `lock: 'full'` with Setup as the reason. Through the real protocol over
 * the real `ObjectQL` engine (its `SchemaRegistry`) and an in-memory driver.
 *
 * ## What was wrong, measured
 *
 * Every sync registers a stored `position_extension` row as a registry item of
 * its type, under the position's name, stamped with the pair that wrote it
 * (`registerStoredPositionExtension`): the security catalog reads the pair off
 * the item. The registry's artifact lookup (`getArtifactItem`) answers any
 * item whose `_packageId` names a package, so `isArtifactBacked` took the
 * row's own registration for an item the pair ships, and `isSealedManagedItem`
 * sealed it (the type takes no environment overlay). The first save passed
 * (nothing was registered yet); after it the read answered `lock: 'full'`,
 * and the second save and the delete were refused `NOT_OVERRIDABLE`. An
 * `object_extension` row is registered as its package's contribution to the
 * object, never as an item, so it never met the seal. The registration is
 * marked `_storedRow: true`; a holder so marked ships nothing.
 *
 * ## What this file pins
 *
 *  - save, save again, delete of the pair's row through the Setup write all
 *    succeed (never `NOT_OVERRIDABLE`); the read between them answers the
 *    Setup lock, not the seal's; after the delete the catalog serves the app's
 *    own sets again; a generic save of a change is refused, an equal one
 *    passes. CONTROL: the pair's `object_extension` row on the
 *    same engine, the same three steps.
 *  - every refusal of the type stays on the Setup write: a package that is not a pair, the
 *    audience anchors, a built-in position, a removed set the app does not
 *    declare, an empty row (each `VALIDATION_ERROR` / 400, nothing stored);
 *    and a code pair's shipped `positionExtensions` entry stays sealed against
 *    a write and a removal (`NOT_OVERRIDABLE` / 403).
 *
 * Test-path resolution: the protocol is `@objectstack/metadata-protocol`'s
 * `dist/`, so a change there is read here after that package is rebuilt.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { createSecurityCatalogReader, positionGrantedSetsByName } from '@objectstack/core';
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
const OPS = 'com.example.ops';
const OPS_PAIR = `${OPS}.custom`;
const ADDON = 'com.example.addon';
const POSITION = 'crm_sales_rep';
const APP_SETS = ['crm_sales_user', 'crm_quote_user'];

const set = (name: string) => ({ name, label: name, objects: {} });

async function boot() {
  const engine = new ObjectQL();
  const { driver, stores } = makeMemoryDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(sysMetadataObject, 'test-package');
  for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
  engine.registerApp({
    id: CRM, name: 'crm', version: '1.0.0', namespace: 'crm', type: 'app',
    objects: [{ name: 'crm_lead', label: 'Lead', fields: { name: { name: 'name', label: 'Name', type: 'text' } } }],
    permissions: [set('crm_sales_user'), set('crm_quote_user'), set('crm_auditor')],
    positions: [{ name: POSITION, label: 'Sales Rep', permissionSets: APP_SETS }],
  } as any);
  // A second app whose pair is installed as CODE, shipping its adjustment: managed content.
  engine.registerApp({
    id: OPS, name: 'ops', version: '1.0.0', namespace: 'ops', type: 'app',
    permissions: [set('ops_user'), set('ops_auditor')],
    positions: [{ name: 'ops_agent', label: 'Agent', permissionSets: ['ops_user'] }],
  } as any);
  engine.registerApp({
    id: OPS_PAIR, name: 'ops-custom', version: '1.0.0', namespace: 'ops_custom', type: 'app', dependencies: { [OPS]: '^1.0.0' },
    positionExtensions: [{ extend: 'ops_agent', addSets: [{ name: 'ops_auditor', package: OPS }] }],
  } as any);
  const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
  await (protocol as any).installPackage({ manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [CRM]: '^1' } } });
  await (protocol as any).installPackage({ manifest: { id: ADDON, name: 'addon', version: '0.1.0', type: 'app', namespace: 'addon', dependencies: { [CRM]: '^1' } } });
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
    return { ok: false as const, code: e?.code, status: e?.status };
  }
}

const ADJUSTMENT = { extend: POSITION, addSets: [{ name: 'crm_auditor', package: CRM }], removeSets: ['crm_quote_user'] };
const savePosition = (protocol: any, packageId: string, name: string, item: Record<string, unknown>) =>
  protocol.saveMetaItem({ type: 'position_extension', name, packageId, item });
/** The Setup door's write of the row (`null`: delete it), pinned to the active row as stored. */
const setupWrite = async (protocol: any, packageId: string, name: string, item: Record<string, unknown> | null) => {
  let parentVersion: string | null = null;
  try {
    const read = await protocol.getMetaItem({ type: 'position_extension', name, packageId });
    parentVersion = read?.item && typeof read?.version === 'string' ? read.version : null;
  } catch { /* no row */ }
  return protocol.writePositionAdjustment({ name, packageId, item, parentVersion });
};
const lockOf = async (protocol: any, type: string, name: string, packageId: string) => {
  const read = await protocol.getMetaItem({ type, name, packageId });
  return { lock: read?.lock, editable: read?.editable, deletable: read?.deletable };
};
const activeRows = (stores: Map<string, Map<string, Record<string, unknown>>>, type: string, packageId: string) =>
  Array.from(stores.get('sys_metadata')?.values() ?? []).filter((r) => r.type === type && r.package_id === packageId && r.state === 'active');
const grantedSets = async (engine: ObjectQL) => {
  const catalog = createSecurityCatalogReader({ registry: engine.registry as any, metadata: { get: () => undefined, list: () => [] } as any });
  const read = await positionGrantedSetsByName(catalog, POSITION);
  return { adjustment: read?.granted.adjustment, sets: read?.granted.sets.map((s) => s.name) };
};
const shippedEntries = (registry: any, name: string) =>
  (registry.listItems('position_extension') as any[])
    .filter((i) => i?.name === name)
    .map((i) => ({ packageId: i._packageId, storedRow: i._storedRow === true }));
const UNLOCKED = { lock: 'none', editable: true, deletable: true };
/** [ADR-0168 D3.2] The read of an app position's adjustment: only Setup changes it. */
const SETUP_ONLY = { lock: 'full', editable: false, deletable: false };

describe('a pair\'s `position_extension` row is editable and deletable, as its `object_extension` row is', () => {
  it('save, save again, delete through the Setup write: each succeeds, the read answers the Setup lock, and the delete restores the app\'s sets', async () => {
    const { engine, protocol, stores } = await boot();
    expect(await grantedSets(engine), 'precondition: the app\'s own sets').toEqual({ adjustment: 'none', sets: APP_SETS });

    expect(await outcome(() => setupWrite(protocol, PAIR, POSITION, ADJUSTMENT)), 'first save').toEqual({ ok: true });
    expect(await grantedSets(engine), 'the adjustment is composed').toEqual({ adjustment: 'adjusted', sets: ['crm_sales_user', 'crm_auditor'] });
    expect(await lockOf(protocol, 'position_extension', POSITION, PAIR), 'the saved row reads Setup-only, never sealed').toEqual(SETUP_ONLY);

    // Byte-identical, then changed: both are writes of the pair's own row.
    expect(await outcome(() => setupWrite(protocol, PAIR, POSITION, ADJUSTMENT)), 'second save, identical').toEqual({ ok: true });
    const keepAll = { extend: POSITION, addSets: [{ name: 'crm_auditor', package: CRM }] };
    expect(await outcome(() => setupWrite(protocol, PAIR, POSITION, keepAll)), 'third save, changed').toEqual({ ok: true });
    expect(await grantedSets(engine)).toEqual({ adjustment: 'adjusted', sets: [...APP_SETS, 'crm_auditor'] });
    expect(await lockOf(protocol, 'position_extension', POSITION, PAIR)).toEqual(SETUP_ONLY);

    // A generic save: the row as stored passes, a change is refused.
    expect(await outcome(() => savePosition(protocol, PAIR, POSITION, keepAll)), 'generic save, equal').toEqual({ ok: true });
    expect(await outcome(() => savePosition(protocol, PAIR, POSITION, ADJUSTMENT)), 'generic save, changed')
      .toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });

    expect(await outcome(() => setupWrite(protocol, PAIR, POSITION, null)), 'delete').toEqual({ ok: true });
    expect(activeRows(stores, 'position_extension', PAIR), 'no row is left').toEqual([]);
    expect(await grantedSets(engine), 'the app\'s own sets are served again').toEqual({ adjustment: 'none', sets: APP_SETS });
  });

  it('CONTROL: the pair\'s `object_extension` row on the same engine takes the same three steps', async () => {
    const { protocol, stores } = await boot();
    const save = (label: string) => protocol.saveMetaItem({
      type: 'object_extension', name: 'crm_lead', packageId: PAIR,
      item: { extend: 'crm_lead', fields: { region__c: { name: 'region__c', label, type: 'text' } } },
    });
    expect(await outcome(() => save('Region')), 'first save').toEqual({ ok: true });
    expect(await lockOf(protocol, 'object_extension', 'crm_lead', PAIR)).toEqual(UNLOCKED);
    expect(await outcome(() => save('Region')), 'second save').toEqual({ ok: true });
    expect(await outcome(() => protocol.deleteMetaItem({ type: 'object_extension', name: 'crm_lead', packageId: PAIR })), 'delete').toEqual({ ok: true });
    expect(activeRows(stores, 'object_extension', PAIR)).toEqual([]);
  });
});

describe('every other refusal of a `position_extension` write stays', () => {
  it.each([
    ['a package that is not a pair', ADDON, POSITION, ADJUSTMENT],
    ['the audience anchor `everyone`', PAIR, 'everyone', { extend: 'everyone', addSets: [{ name: 'crm_auditor', package: CRM }] }],
    ['the audience anchor `guest`', PAIR, 'guest', { extend: 'guest', addSets: [{ name: 'crm_auditor', package: CRM }] }],
    ['a built-in position', PAIR, 'org_admin', { extend: 'org_admin', addSets: [{ name: 'crm_auditor', package: CRM }] }],
    ['a removed set the app does not declare', PAIR, POSITION, { extend: POSITION, removeSets: ['crm_auditor'] }],
    ['an empty row', PAIR, POSITION, { extend: POSITION, addSets: [], removeSets: [] }],
  ] as const)('refuses %s on the Setup write, and stores nothing', async (_label, packageId, name, item) => {
    const { protocol, stores } = await boot();
    expect(await outcome(() => setupWrite(protocol, packageId, name, item as Record<string, unknown>)))
      .toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
    expect(activeRows(stores, 'position_extension', packageId)).toEqual([]);
  });

  it('refuses them after the pair\'s row is saved too: the freed row frees no other write', async () => {
    const { protocol } = await boot();
    expect(await outcome(() => setupWrite(protocol, PAIR, POSITION, ADJUSTMENT))).toEqual({ ok: true });
    expect(await outcome(() => setupWrite(protocol, ADDON, POSITION, ADJUSTMENT))).toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
    expect(await outcome(() => setupWrite(protocol, PAIR, POSITION, { extend: POSITION, removeSets: ['crm_auditor'] })))
      .toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
    expect(await outcome(() => setupWrite(protocol, PAIR, POSITION, { extend: POSITION, addSets: [], removeSets: [] })))
      .toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
  });

  it('a code pair\'s shipped `positionExtensions` entry stays sealed against a write and a removal', async () => {
    const { protocol, registry, stores } = await boot();
    // The seal itself — the verdict this change could open — still answers for the shipped entry, in
    // the seal's own vocabulary: the write names the read-only pair, so it is that package's lock.
    const SEALED = { save: { code: 'ITEM_LOCKED', status: 403 }, delete: { code: 'NOT_OVERRIDABLE', status: 403 } };
    for (const operation of ['save', 'delete'] as const) {
      const verdict: any = protocol.packagedBaseRefusal({ type: 'position_extension', name: 'ops_agent', operation, packageId: OPS_PAIR });
      expect(verdict ? { code: verdict.code, status: verdict.status } : null, operation).toEqual(SEALED[operation]);
    }
    // …the save door refuses the write, and the read reports the entry neither editable nor deletable.
    const shipped = { extend: 'ops_agent', addSets: [{ name: 'ops_auditor', package: OPS }] };
    expect(await outcome(() => savePosition(protocol, OPS_PAIR, 'ops_agent', shipped))).toEqual({ ok: false, ...SEALED.save });
    expect(await lockOf(protocol, 'position_extension', 'ops_agent', OPS_PAIR)).toMatchObject({ editable: false, deletable: false });
    expect(activeRows(stores, 'position_extension', OPS_PAIR), 'nothing was stored').toEqual([]);
    expect(shippedEntries(registry, 'ops_agent'), 'the shipped entry is still registered, unmarked').toEqual([{ packageId: OPS_PAIR, storedRow: false }]);
  });
});
