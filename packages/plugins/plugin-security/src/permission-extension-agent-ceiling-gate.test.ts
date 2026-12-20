// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3, ADR-0168 D3.3] An adjustment of an app's permission set that
 * leaves the set above the agent ceiling while an AI service account holds it
 * is refused at the `permission_extension` door, naming the accounts and the
 * items and pointing to `readScope: 'org'`
 * (`permission-extension-agent-ceiling-gate.ts`).
 *
 * The gate's arms run against doubles: the three assignment tables the
 * holder read walks, and a hand-made security catalog bound to the engine
 * that serves the app's set. The holder read and its fault arms are the
 * `permission` gate's own and are pinned in
 * `agent-held-permission-set-edit-gate.test.ts`; the doors reaching this gate
 * (draft save, active save, restore) are pinned over the real protocol and
 * the real `ObjectQL` registry in the last block of this file.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import type { PermissionSet } from '@objectstack/spec/security';
import {
  bindSecurityCatalogReader,
  createSecurityCatalogReader,
  type SecurityCatalogEntry,
  type SecurityCatalogReader,
} from '@objectstack/core';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';
import { resolveThrownHttpError } from '@objectstack/types';
import { clampPermissionSetToAgentCeiling } from './agent-ceiling-clamp.js';
import {
  adjustmentOf,
  permissionExtensionAgentCeilingGate,
  registerPermissionExtensionAgentCeilingGate,
} from './permission-extension-agent-ceiling-gate.js';

type Row = Record<string, unknown>;

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const SET = 'crm_sales_user';

const ACCOUNT = { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true };
const appSet = (extra: Row = {}): Row => ({
  name: SET, label: 'CRM sales user', _packageId: CRM, objects: { crm_account: { ...ACCOUNT } }, ...extra,
});

interface World {
  app?: Row | null;
  users?: Row[];
  grants?: Row[];
  assignments?: Row[];
  positions?: Array<{ name: string; permissionSets: string[] }>;
  /** Resolving the app's set throws. */
  catalogThrows?: boolean;
}

/**
 * The holder read's tables, as ObjectQL answers them: a scalar equality, `$in`
 * or `$gt` (the keyset page) and nothing else, then the caller's order by id
 * and its bound, applied after the filter.
 */
function holderRows(tables: Record<string, Row[]>, object: string, query: any): Row[] {
  let rows = (tables[object] ?? []).filter((r) =>
    Object.entries(query?.where ?? {}).every(([k, v]) => {
      if (v !== null && typeof v === 'object') {
        if ('$in' in (v as any)) return (v as any).$in.includes(r[k]);
        if ('$gt' in (v as any)) return String(r[k] ?? '') > (v as any).$gt;
        throw new Error(`test double: unsupported WHERE at '${k}'`);
      }
      return r[k] === v;
    }));
  if (query?.orderBy?.[0]?.field === 'id') rows = [...rows].sort((a, b) => (String(a.id ?? '') < String(b.id ?? '') ? -1 : 1));
  return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
}

function makeEngine(world: World) {
  const tables: Record<string, Row[]> = {
    sys_user: world.users ?? [],
    sys_user_permission_set: world.grants ?? [],
    sys_user_position: world.assignments ?? [],
  };
  const app = world.app === undefined ? appSet() : world.app;
  const engine = {
    getSchema: (object: string) =>
      object === 'crm_account' ? { label: 'Account' } : object in tables ? { name: object } : undefined,
    find: vi.fn(async (object: string, query: any) => {
      expect(query.context?.isSystem).toBe(true);
      return holderRows(tables, object, query);
    }),
  };
  const positionEntries: SecurityCatalogEntry[] = (world.positions ?? []).map((p) => ({
    type: 'position', name: p.name, definition: { name: p.name, permissionSets: p.permissionSets }, source: 'registry',
  }));
  const setEntry: SecurityCatalogEntry | undefined = app
    ? { type: 'permission', name: SET, definition: app, source: 'registry', packageId: CRM }
    : undefined;
  const catalog: SecurityCatalogReader = {
    async resolve(type, name, scope) {
      if (type === 'position') return positionEntries.find((p) => p.name === name);
      if (world.catalogThrows) throw new Error('catalog unreadable');
      if (name !== SET) return undefined;
      return !scope?.packageId || scope.packageId === CRM ? setEntry : undefined;
    },
    async list(type) {
      return type === 'position' ? positionEntries : setEntry ? [setEntry] : [];
    },
  };
  bindSecurityCatalogReader(engine, catalog);
  return engine;
}

const BOT = { id: 'usr_bot', name: 'Field Assistant', principal_kind: 'agent' };
const BOT2 = { id: 'usr_bot2', name: 'Ops Assistant', principal_kind: 'agent' };
const PERSON = { id: 'usr_ann', name: 'Ann', principal_kind: 'human' };
const BOT_GRANT = { id: 'g1', user_id: 'usr_bot', permission_set: SET, permission_set_package: CRM };

const extension = (cells: Row): Row => ({ extend: SET, package: CRM, basedOn: '4.0.0', ...cells });
const viewAll = extension({ objects: { crm_account: { viewAllRecords: true } } });
const orgWide = extension({ objects: { crm_account: { readScope: 'org' } } });

async function refusalOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the save to be refused');
}

describe('permission_extension agent-ceiling gate', () => {
  it('refuses View All added to an app set an AI account holds directly, naming the account and the item', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    const gate = permissionExtensionAgentCeilingGate(engine);
    const env = resolveThrownHttpError(
      await refusalOf(() => gate({ name: SET, body: viewAll, packageId: PAIR, userTextLocales: ['zh-CN'] })),
    );
    expect(env.status).toBe(400);
    expect(env.code).toBe('VALIDATION_FAILED');
    const fields = (env.details?.fields ?? []) as any[];
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({
      field: 'objects.crm_account.viewAllRecords',
      code: 'invalid_value',
      constraint: { principalKind: 'agent', accounts: ['usr_bot'], remedy: { readScope: 'org' } },
    });
    expect(env.message).toContain("Permission set 'crm_sales_user'");
    expect(env.message).toContain("'Field Assistant' (usr_bot) directly");
    expect(env.message).toContain("readScope to 'org'");
    expect(env.userMessage).toContain('Field Assistant');
    expect(env.userMessage).toContain('Account的查看全部');
  });

  it('refuses it for an AI account holding the app set through a position', async () => {
    const engine = makeEngine({
      users: [BOT2],
      positions: [{ name: 'crm_sales_rep', permissionSets: [SET] }],
      assignments: [{ id: 'a1', user_id: 'usr_bot2', position: 'crm_sales_rep' }],
    });
    const env = resolveThrownHttpError(
      await refusalOf(() => permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR })),
    );
    expect(env).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(env.message).toContain("'Ops Assistant' (usr_bot2) through position 'crm_sales_rep'");
    expect(env.userMessage).toContain('View All on Account');
  });

  it('refuses a set people and an AI account share, naming only the account, and says to split it', async () => {
    const engine = makeEngine({
      users: [BOT, PERSON],
      grants: [{ id: 'g0', user_id: 'usr_ann', permission_set: SET, permission_set_package: CRM }, BOT_GRANT],
    });
    const env = resolveThrownHttpError(
      await refusalOf(() => permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR })),
    );
    expect(((env.details?.fields ?? []) as any[])[0].constraint.accounts).toEqual(['usr_bot']);
    expect(env.message).not.toContain('usr_ann');
    expect(env.message).toContain('split it first');
  });

  it('saves the same extension when no AI account holds the set', async () => {
    const engine = makeEngine({
      users: [BOT, PERSON],
      grants: [{ id: 'g0', user_id: 'usr_ann', permission_set: SET, permission_set_package: CRM }],
    });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
  });

  it('saves a within-ceiling extension (readScope org) of an AI-held set, reading no holder', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: orgWide, packageId: PAIR }))
      .resolves.toBeUndefined();
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('judges the set as composed: a breaching cell the app ships is refused until the extension turns it off', async () => {
    const engine = makeEngine({
      app: appSet({ objects: { crm_account: { ...ACCOUNT, modifyAllRecords: true, viewAllRecords: true } } }),
      users: [BOT],
      grants: [BOT_GRANT],
    });
    const gate = permissionExtensionAgentCeilingGate(engine);
    const unrelated = extension({ objects: { crm_account: { allowExport: false } } });
    const env = resolveThrownHttpError(await refusalOf(() => gate({ name: SET, body: unrelated, packageId: PAIR })));
    expect(((env.details?.fields ?? []) as any[]).map((f) => f.field)).toEqual([
      'objects.crm_account.viewAllRecords',
      'objects.crm_account.modifyAllRecords',
    ]);
    const turnedOff = extension({ objects: { crm_account: { viewAllRecords: false, modifyAllRecords: false, readScope: 'org' } } });
    await expect(gate({ name: SET, body: turnedOff, packageId: PAIR })).resolves.toBeUndefined();
  });

  it('refuses a system permission the extension adds, and admits removing the app\'s', async () => {
    const engine = makeEngine({ app: appSet({ systemPermissions: ['setup.access'] }), users: [BOT], grants: [BOT_GRANT] });
    const gate = permissionExtensionAgentCeilingGate(engine);
    const added = extension({ systemPermissions: { add: ['manage_users'] } });
    expect(((resolveThrownHttpError(await refusalOf(() => gate({ name: SET, body: added, packageId: PAIR }))).details?.fields ?? []) as any[])
      .map((f) => f.field)).toEqual(['systemPermissions']);
    const removed = extension({ systemPermissions: { remove: ['setup.access'] } });
    await expect(gate({ name: SET, body: removed, packageId: PAIR })).resolves.toBeUndefined();
  });

  it('counts only grants of the app\'s set: a grant of another package\'s same-name set does not hold it', async () => {
    const engine = makeEngine({
      users: [BOT],
      grants: [{ id: 'g1', user_id: 'usr_bot', permission_set: SET, permission_set_package: 'com.example.other' }],
    });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
  });

  it('proceeds, at warn, when the holders cannot be read and none read is an AI account: the clamp still holds', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    engine.find.mockImplementation(async () => { throw new Error('driver down'); });
    const warn = vi.fn();
    await expect(permissionExtensionAgentCeilingGate(engine, { warn })({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toContain('NOT checked');
  });

  // ── what the item judges own: the gate passes over it ───────────────────

  it.each([
    ['a write bound to no package', viewAll, undefined],
    ['a write bound to a package that is not a pair', viewAll, CRM],
    ['a body naming another set', { ...viewAll, extend: 'other_set' }, PAIR],
    ['a body naming another app', { ...viewAll, package: 'com.example.other' }, PAIR],
    ['a body the schema refuses', extension({ objects: { crm_account: { viewEverything: true } } }), PAIR],
    ['a body whose composition contradicts itself', extension({ objects: { crm_account: { viewAllRecords: true, readScope: 'org' } } }), PAIR],
  ] as const)('passes over %s, reading no holder', async (_what, body, packageId) => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body, packageId })).resolves.toBeUndefined();
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('proceeds, at warn, when the app\'s set cannot be read through the catalog', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT], catalogThrows: true });
    const warn = vi.fn();
    await expect(permissionExtensionAgentCeilingGate(engine, { warn })({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toContain('NOT checked');
  });

  it('judges the app\'s own set when the set is adjusted now, never the composed set the catalog serves', async () => {
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    // A stored adjustment carrying View All, as the catalog serves it composed:
    // the save that replaces it with an unrelated cell is judged against the
    // app's own set, so it is admitted (against the served set it would be refused).
    const catalog = {
      async resolve() {
        return {
          type: 'permission', name: SET, source: 'registry', packageId: CRM,
          definition: { ...appSet(), objects: { crm_account: { ...ACCOUNT, viewAllRecords: true } } },
          adjustment: { status: 'adjusted', packageId: PAIR, original: appSet() },
        };
      },
      async list() { return []; },
    };
    bindSecurityCatalogReader(engine, catalog as unknown as SecurityCatalogReader);
    const unrelated = extension({ objects: { crm_account: { allowExport: false } } });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: unrelated, packageId: PAIR }))
      .resolves.toBeUndefined();
  });

  it('passes over an extension of a set the app does not ship', async () => {
    const engine = makeEngine({ app: null, users: [BOT], grants: [BOT_GRANT] });
    await expect(permissionExtensionAgentCeilingGate(engine)({ name: SET, body: viewAll, packageId: PAIR }))
      .resolves.toBeUndefined();
  });

  it('peels the envelope a read stamps before judging', () => {
    const asRead = { ...viewAll, name: SET, _packageId: PAIR, _provenance: 'package', _lock: 'none' };
    expect(adjustmentOf(SET, asRead, PAIR)).toEqual({
      base: CRM, extension: { extend: SET, package: CRM, basedOn: '4.0.0', objects: { crm_account: { viewAllRecords: true } } },
    });
  });
});

describe('registerPermissionExtensionAgentCeilingGate', () => {
  it('registers one gate, on permission_extension, that refuses through the seam', async () => {
    const gates = new Map<string, (ctx: any) => Promise<void>>();
    const engine = makeEngine({ users: [BOT], grants: [BOT_GRANT] });
    expect(registerPermissionExtensionAgentCeilingGate({ registerAuthoringGate: (t: string, g: any) => gates.set(t, g) }, engine)).toBe(true);
    expect([...gates.keys()]).toEqual(['permission_extension']);
    const env = resolveThrownHttpError(await refusalOf(() =>
      gates.get('permission_extension')!({ type: 'permission_extension', name: SET, body: viewAll, packageId: PAIR, state: 'draft' })));
    expect(env).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
  });

  it('answers false on a protocol without the seam', () => {
    expect(registerPermissionExtensionAgentCeilingGate({}, makeEngine({}))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The doors: the real protocol's draft save, active save and restore
// ---------------------------------------------------------------------------

/** `sys_metadata`, as the protocol's repository reads and writes it. */
const SYS_METADATA: ServiceObject = {
  name: 'sys_metadata', label: 'System Metadata',
  fields: Object.fromEntries([
    ['id', 'text'], ['type', 'text'], ['name', 'text'], ['organization_id', 'text'], ['package_id', 'text'],
    ['bundle_member', 'text'], ['metadata', 'textarea'], ['draft_changes', 'textarea'], ['checksum', 'text'],
    ['state', 'text'], ['version', 'number'], ['created_at', 'datetime'], ['updated_at', 'datetime'],
  ].map(([name, type]) => [name, { name, label: name, type }])) as ServiceObject['fields'],
};

/** A driver over in-memory tables: equality, `$in`, `$and` / `$or`; enough for the repository's reads. */
function memoryDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { let s = stores.get(o); if (!s) { s = new Map(); stores.set(o, s); } return s; };
  let nextId = 0;
  const meets = (row: Row, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]) => {
      if (k === '$and' && Array.isArray(v)) return v.every((w) => meets(row, w));
      if (k === '$or' && Array.isArray(v)) return v.some((w) => meets(row, w));
      if (k.startsWith('$')) return true;
      const value = row[k] === undefined ? null : row[k];
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) return (v as any).$in.includes(value);
      const expected = v && typeof v === 'object' && '$eq' in (v as any) ? (v as any).$eq : v;
      return value === (expected === undefined ? null : expected);
    });
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) {
      const rows = [...storeFor(o).values()].filter((r) => meets(r, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(o: string, ast: any) { return [...storeFor(o).values()].find((r) => meets(r, ast?.where)) ?? null; },
    async create(o: string, data: Row) { nextId += 1; const id = (data.id as string) ?? `r_${nextId}`; const row = { ...data, id }; storeFor(o).set(id, row); return row; },
    async update(o: string, id: string, data: Row) { const cur = storeFor(o).get(id); if (!cur) throw new Error(`not found ${o}/${id}`); const u = { ...cur, ...data, id }; storeFor(o).set(id, u); return u; },
    async upsert(o: string, data: Row) { const id = data.id as string | undefined; return id && storeFor(o).has(id) ? this.update(o, id, data) : this.create(o, data); },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async bulkCreate(o: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, stores };
}

/** The CRM app: `crm_sales_user` on `crm_account`, given by the position `crm_sales_rep`. */
const crmApp = () => ({
  id: CRM, name: CRM, version: '4.0.0', namespace: 'crm', type: 'app',
  objects: [{ name: 'crm_account', label: 'Account', fields: { name: { name: 'name', type: 'text' } } }],
  permissions: [{ name: SET, label: 'CRM sales user', objects: { crm_account: { ...ACCOUNT } } }],
  positions: [{ name: 'crm_sales_rep', label: 'Sales rep', permissionSets: [SET] }],
});

type Proto = {
  saveMetaItem(req: Row): Promise<unknown>;
  rollbackMetaItem(req: Row): Promise<unknown>;
  writePermissionSetAdjustment(req: Row): Promise<unknown>;
  getMetaItem(req: Row): Promise<any>;
  installPackage(req: Row): Promise<unknown>;
};

/**
 * One node: the real protocol over a real `ObjectQL` registry (the app and
 * its pair installed), this gate registered on it as the plugin's start
 * hook registers it. The gate's holder reads go to `tables` (the three
 * assignment tables), with the real security catalog over the registry bound
 * beside them, so the positions it walks are the app's own.
 */
async function bootDoors() {
  const engine = new ObjectQL();
  const { driver, stores } = memoryDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  (engine.registry as { logLevel?: string }).logLevel = 'silent';
  engine.registry.registerObject(SYS_METADATA, 'test-package');
  for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
  engine.registerApp(crmApp() as any);
  const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as unknown as Proto;
  await protocol.installPackage({
    manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [CRM]: '^4' } },
  });
  const tables: Record<string, Row[]> = { sys_user: [], sys_user_permission_set: [], sys_user_position: [] };
  const catalog = createSecurityCatalogReader({
    registry: engine.registry as any, metadata: { get: async () => undefined, list: async () => [] } as any,
  });
  const holderEngine = {
    registry: engine.registry,
    getSchema: (object: string) => (object in tables ? { name: object } : engine.registry.getObject?.(object)),
    find: async (object: string, query: any) => holderRows(tables, object, query),
  };
  bindSecurityCatalogReader(holderEngine, catalog);
  expect(registerPermissionExtensionAgentCeilingGate(protocol, holderEngine)).toBe(true);
  /** The Setup door's one write of the row, pinned to the active row it read. */
  const setupWrite = async (item: Row, userTextLocales?: string[]) => {
    let parentVersion: string | null = null;
    try {
      const read = await protocol.getMetaItem({ type: 'permission_extension', name: SET, packageId: PAIR });
      parentVersion = read?.item && typeof read?.version === 'string' ? read.version : null;
    } catch { /* no row yet */ }
    return protocol.writePermissionSetAdjustment({
      name: SET, packageId: PAIR, item, parentVersion, note: 'test', actor: 'usr_admin', ...(userTextLocales ? { userTextLocales } : {}),
    })
      .then(() => null, (e: unknown) => e);
  };
  const rows = () => [...(stores.get('sys_metadata')?.values() ?? [])]
    .filter((r) => r.type === 'permission_extension' && r.package_id === PAIR)
    .map((r) => ({ state: r.state, objects: JSON.parse(String(r.metadata)).objects }));
  return { engine, protocol, tables, catalog, setupWrite, rows };
}

const savedWritable = process.env.OS_METADATA_WRITABLE;
const resetWritable = () => {
  ObjectStackProtocolImplementation.resetEnvWritableCache();
  resetEnvWritableMetadataTypes();
};

describe('[ADR-0151 D3, ADR-0168 D3.3] the permission_extension doors reach the agent-ceiling gate', () => {
  beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; resetWritable(); });
  afterEach(() => {
    if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE; else process.env.OS_METADATA_WRITABLE = savedWritable;
    resetWritable();
  });

  const refusedNaming = (err: unknown, holder: string) => {
    const env = resolveThrownHttpError(err);
    expect(env).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    expect(((env.details?.fields ?? []) as any[]).map((f) => f.field)).toEqual(['objects.crm_account.viewAllRecords']);
    expect(env.message).toContain(holder);
  };

  for (const [how, hold, holder] of [
    ['directly', (t: Record<string, Row[]>) => { t.sys_user_permission_set!.push(BOT_GRANT); }, "'Field Assistant' (usr_bot) directly"],
    ['through a position', (t: Record<string, Row[]>) => { t.sys_user_position!.push({ id: 'a1', user_id: 'usr_bot', position: 'crm_sales_rep' }); }, "'Field Assistant' (usr_bot) through position 'crm_sales_rep'"],
  ] as const) {
    it(`an AI account holding the app set ${how}: the active save, the draft save and the restore of View All are refused, nothing written`, async () => {
      const rig = await bootDoors();
      // CONTROL: before any AI account holds the set, the Setup door's View All lands.
      expect(await rig.setupWrite(viewAll)).toBeNull();
      expect(rig.rows()).toEqual([{ state: 'active', objects: { crm_account: { viewAllRecords: true } } }]);
      // ...and the clamp, unchanged, clears it for an AI account reading the composed set.
      const served = (await rig.catalog.resolve('permission', SET))!.definition as unknown as PermissionSet;
      expect((served.objects as any).crm_account.viewAllRecords).toBe(true);
      expect((clampPermissionSetToAgentCeiling(served).objects as any).crm_account.viewAllRecords).toBe(false);

      rig.tables.sys_user!.push(BOT);
      hold(rig.tables);

      // Active save (the Setup door's own write) of another breaching body.
      refusedNaming(await rig.setupWrite(extension({ objects: { crm_account: { viewAllRecords: true, allowExport: false } } })), holder);
      // Draft save of the published body (the generic door admits an unchanged row, so it reaches the gate).
      refusedNaming(await rig.protocol.saveMetaItem({
        type: 'permission_extension', name: SET, packageId: PAIR, item: viewAll, mode: 'draft',
      }).then(() => null, (e: unknown) => e), holder);
      // Restore of the published version (a permission_extension's history is the name's: no package selector).
      refusedNaming(await rig.protocol.rollbackMetaItem({
        type: 'permission_extension', name: SET, toVersion: 1,
      }).then(() => null, (e: unknown) => e), holder);
      // Nothing written by any of the three: the one active row, no draft.
      expect(rig.rows()).toEqual([{ state: 'active', objects: { crm_account: { viewAllRecords: true } } }]);

      // Within the ceiling (View All off, readScope org), the Setup door's save lands.
      expect(await rig.setupWrite(orgWide)).toBeNull();
      expect(rig.rows()).toEqual([{ state: 'active', objects: { crm_account: { readScope: 'org' } } }]);
    }, 30_000);
  }

  it('the Setup door\'s write carries the caller\'s locale: the refusal\'s userMessage is in it', async () => {
    const rig = await bootDoors();
    rig.tables.sys_user!.push(BOT);
    rig.tables.sys_user_permission_set!.push(BOT_GRANT);
    const zh = resolveThrownHttpError(await rig.setupWrite(viewAll, ['zh-CN']));
    expect(zh).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    expect(zh.userMessage).toContain('Account的查看全部');
    // CONTROL: the same refusal with no locale stated speaks English.
    const en = resolveThrownHttpError(await rig.setupWrite(viewAll));
    expect(en).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    expect(en.userMessage).toContain('Field Assistant');
    expect(en.userMessage).not.toContain('查看全部');
    expect(rig.rows()).toEqual([]);
  }, 30_000);

  it('the Setup door\'s judge-only ask (`judgeOnly`) answers the save\'s refusal and writes nothing', async () => {
    const rig = await bootDoors();
    const judge = (item: Row) => rig.protocol.writePermissionSetAdjustment({
      name: SET, packageId: PAIR, item, parentVersion: null, judgeOnly: true, userTextLocales: ['zh-CN'],
    }).then((r) => r, (e: unknown) => e);
    // CONTROL: before any AI account holds the set, the judge admits View All and writes nothing.
    expect(await judge(viewAll)).toEqual({ published: 'judged' });
    expect(rig.rows()).toEqual([]);
    rig.tables.sys_user!.push(BOT);
    rig.tables.sys_user_permission_set!.push(BOT_GRANT);
    const refused = await judge(viewAll);
    refusedNaming(refused, "'Field Assistant' (usr_bot) directly");
    expect(resolveThrownHttpError(refused).userMessage).toContain('Account的查看全部');
    // Within the ceiling the judge admits; a deletion (`item: null`) is never judged.
    expect(await judge(orgWide)).toEqual({ published: 'judged' });
    expect(await rig.protocol.writePermissionSetAdjustment({
      name: SET, packageId: PAIR, item: null, parentVersion: null, judgeOnly: true,
    })).toEqual({ published: 'judged' });
    expect(rig.rows()).toEqual([]);
  }, 30_000);

  it('the same View All saves at every door when only people hold the set', async () => {
    const rig = await bootDoors();
    rig.tables.sys_user!.push(BOT, PERSON);
    rig.tables.sys_user_permission_set!.push({ id: 'g0', user_id: 'usr_ann', permission_set: SET, permission_set_package: CRM });
    expect(await rig.setupWrite(viewAll)).toBeNull();
    expect(await rig.protocol.saveMetaItem({
      type: 'permission_extension', name: SET, packageId: PAIR, item: viewAll, mode: 'draft',
    }).then(() => null, (e: unknown) => e)).toBeNull();
    expect(await rig.protocol.rollbackMetaItem({
      type: 'permission_extension', name: SET, toVersion: 1,
    }).then(() => null, (e: unknown) => e)).toBeNull();
  }, 30_000);
});
