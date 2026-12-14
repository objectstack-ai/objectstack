// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39738, ruling 7411414171 (B) — the served object read carries each
 * validation rule's provenance (`_validationRuleProvenance`), through the real
 * protocol over the real `ObjectQL` engine and an in-memory driver.
 *
 * A code package owns `crm_lead` with one rule; a partner package extends it
 * with a rule of its own; the base's paired `.custom` package publishes a
 * suffixed rule through the save door, and holds a stored copy under the
 * package rule's name (a row from before the suffix rule, registered as the
 * sync registers it: the save door refuses that name today). Pinned here:
 *
 *  - the served by-name read and the served list read carry the decoration:
 *    each served rule with its package and `active`, the held copy `held`
 *    with the package whose rule runs;
 *  - the execution face and the pending-draft read carry none;
 *  - CONTROL: before any package extends the object, no decoration.
 *
 * Test-path resolution: the protocol is `@objectstack/metadata-protocol`'s
 * `dist/`, so a change there is read here after that package is rebuilt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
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

const BASE = 'com.example.crm';
const PARTNER = 'com.example.tax';
const PAIR = `${BASE}.custom`;
const OBJ = 'crm_lead';

const rule = (name: string, condition: string) => ({ type: 'script', name, message: `${name} refused.`, condition });
const CAP = rule('name_required', "record.name == ''");

async function boot(opts: { partner?: boolean; storedBase?: boolean } = {}) {
  const engine = new ObjectQL();
  const { driver } = makeMemoryDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(sysMetadataObject, 'test-package');
  for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
  // `storedBase`: the package ships no object; the test saves it through the door.
  if (opts.storedBase) (engine.registry as any).installPackage({ id: BASE, name: 'crm', version: '1.0.0', namespace: 'crm' }, 'code');
  else engine.registerApp({
    id: BASE, name: 'crm', version: '1.0.0', namespace: 'crm', type: 'app',
    objects: [{ name: OBJ, label: 'Lead', fields: { name: { name: 'name', label: 'Name', type: 'text' } }, validations: [CAP] }],
  } as any);
  if (opts.partner) {
    engine.registerApp({
      id: PARTNER, name: 'tax', version: '1.0.0', namespace: 'crm', type: 'app', dependencies: { [BASE]: '^1.0.0' },
      objectExtensions: [{ extend: OBJ, validations: [rule('tax_id_set', 'record.name == "x"')] }],
    } as any);
  }
  const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
  await (protocol as any).installPackage({ manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^1' } } });
  return { engine, registry: engine.registry as any, protocol: protocol as any };
}

const savedWritable = process.env.OS_METADATA_WRITABLE;
beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes(); });
afterEach(() => {
  vi.restoreAllMocks();
  if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE; else process.env.OS_METADATA_WRITABLE = savedWritable;
  ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes();
});

const servedObject = async (protocol: any) => (await protocol.getMetaItem({ type: 'object', name: OBJ })).item;

describe('#39738 — the served object read names each validation rule\'s package, and the copy that does not run', () => {
  it('CONTROL: an object no package extends is served without the decoration', async () => {
    const { protocol } = await boot();
    const item = await servedObject(protocol);
    expect(item.validations.map((r: any) => r.name)).toEqual(['name_required']);
    expect('_validationRuleProvenance' in item).toBe(false);
  });

  it('the by-name and list reads carry each served rule\'s package, and the held copy with the package whose rule runs', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { protocol, registry } = await boot({ partner: true });
    const saved = await protocol.saveMetaItem({
      type: 'object_extension', name: OBJ, packageId: PAIR, mode: 'publish',
      item: { extend: OBJ, validations: [rule('mine__c', 'record.name == "y"')] },
    });
    expect(saved, 'precondition: the pair publishes its suffixed rule').toBeTruthy();
    // A stored copy under the package rule's name, from before the suffix rule.
    registry.registerObjectExtension({ extend: OBJ, validations: [{ ...CAP }], _provenance: 'org' }, PAIR);

    const item = await servedObject(protocol);
    expect(item.validations.map((r: any) => r.name)).toEqual(['name_required', 'tax_id_set']);
    expect(item._validationRuleProvenance).toEqual([
      { name: 'name_required', packageId: BASE, state: 'active' },
      { name: 'tax_id_set', packageId: PARTNER, state: 'active' },
      { name: 'name_required', packageId: PAIR, state: 'held', heldBy: BASE },
    ]);

    const listed = ((await protocol.getMetaItems({ type: 'object' })).items as any[]).find((o) => o?.name === OBJ);
    expect(listed?._validationRuleProvenance, 'the list read carries the same decoration').toEqual(item._validationRuleProvenance);

    const execution = (await protocol.getMetaItemForExecution({ type: 'object', name: OBJ }))?.item;
    expect(execution, 'precondition: the execution face answers').toBeTruthy();
    expect('_validationRuleProvenance' in execution, 'the execution face is not decorated').toBe(false);
  });

  it('the pending-draft read carries none, where the served read of the same object does', async () => {
    // A stored object: a code object takes no draft (the save door answers ITEM_LOCKED).
    const { protocol } = await boot({ partner: true, storedBase: true });
    const body = { name: OBJ, label: 'Lead', sharingModel: 'public_read_write', fields: { name: { name: 'name', label: 'Name', type: 'text' } }, validations: [CAP] };
    await protocol.saveMetaItem({ type: 'object', name: OBJ, packageId: BASE, item: body });
    await protocol.saveMetaItem({ type: 'object', name: OBJ, packageId: BASE, mode: 'draft', item: { ...body, label: 'Lead (draft)' } });

    const served = await servedObject(protocol);
    expect(served._validationRuleProvenance, 'CONTROL: the served read of this object is decorated').toEqual([
      { name: 'name_required', packageId: BASE, state: 'active' },
      { name: 'tax_id_set', packageId: PARTNER, state: 'active' },
    ]);

    const draft = (await protocol.getMetaItem({ type: 'object', name: OBJ, state: 'draft' }))?.item;
    expect(draft?.label, 'precondition: the draft read answers the pending draft').toBe('Lead (draft)');
    expect('_validationRuleProvenance' in draft, 'the pending-draft read is not decorated').toBe(false);

    // [L2 S1] The preview arm (`previewDrafts`, no `state`: REST `?preview=draft`,
    // MCP `get_metadata_item`'s default) serves the same unfolded draft body, so it
    // carries no list of the published fold either.
    const preview = (await protocol.getMetaItem({ type: 'object', name: OBJ, previewDrafts: true }))?.item;
    expect(preview?._draft, 'precondition: the preview read answers the pending draft').toBe(true);
    expect(preview?.label).toBe('Lead (draft)');
    expect('_validationRuleProvenance' in preview, 'the draft preview is not decorated').toBe(false);
  });

  it('a published pair rule is reported as the pair\'s, beside the package\'s', async () => {
    const { protocol } = await boot();
    await protocol.saveMetaItem({
      type: 'object_extension', name: OBJ, packageId: PAIR, mode: 'publish',
      item: { extend: OBJ, validations: [rule('mine__c', 'record.name == "y"')] },
    });
    const item = await servedObject(protocol);
    expect(item.validations.map((r: any) => r.name)).toEqual(['name_required', 'mine__c']);
    expect(item._validationRuleProvenance).toEqual([
      { name: 'name_required', packageId: BASE, state: 'active' },
      { name: 'mine__c', packageId: PAIR, state: 'active' },
    ]);
  });
});
