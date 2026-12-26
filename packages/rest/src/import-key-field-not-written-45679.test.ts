// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45679] An import that finds records by a key does not write the key back.
 *
 * The person here may edit the note and the discount of a customer, not its
 * code, its branch or its name, as one who maintains a single column by
 * spreadsheet. An import that finds the customers by code was refused on every
 * row, "not permitted to edit [code]", although no code changed.
 *
 * Every case runs the real routes over one live stack: real `ObjectQL`, real
 * SQLite, the real `SecurityPlugin` and protocol.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysImportJob } from '@objectstack/platform-objects/audit';
import { SecurityPlugin } from '@objectstack/plugin-security';
import type { PermissionSet } from '@objectstack/spec/security';
import { RestServer } from './rest-server';

const CUSTOMER = 'qa_customer';
const BRANCH = 'qa_branch';
const readOnly = { readable: true, editable: false };

const CLERK = {
  name: 'clerk',
  label: 'Clerk',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  fields: { [`${CUSTOMER}.code`]: readOnly, [`${CUSTOMER}.branch`]: readOnly, [`${CUSTOMER}.name`]: readOnly },
} as unknown as PermissionSet;
/** May not edit customers at all. */
const READER = {
  name: 'reader',
  label: 'Reader',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }, [CUSTOMER]: { allowRead: true } },
} as unknown as PermissionSet;

const SYS = { context: { isSystem: true } } as never;
const PERSON = { userId: 'usr_1', tenantId: 'org_alpha', positions: [], permissions: [], posture: 'MEMBER' };

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

async function boot(person: PermissionSet = CLERK) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registry.registerObject({
    name: BRANCH, label: 'Branch', tenancy: { enabled: false },
    fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text', label: 'Name' } },
  } as any);
  engine.registry.registerObject({
    name: CUSTOMER, label: 'Customer', tenancy: { enabled: false },
    fields: {
      id: { name: 'id', type: 'text', primaryKey: true },
      code: { name: 'code', type: 'text', label: 'Code' },
      branch: { name: 'branch', type: 'lookup', reference: BRANCH, label: 'Branch' },
      name: { name: 'name', type: 'text', label: 'Name' },
      note: { name: 'note', type: 'text', label: 'Note' },
      discount: { name: 'discount', type: 'number', label: 'Discount' },
    },
  } as any);
  engine.registry.registerObject({ ...SysImportJob, tenancy: { enabled: false } } as any);
  // The door reads the field types through the stored-metadata family.
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject({ ...o, tenancy: { enabled: false } } as any);
  }
  await engine.syncSchemas();
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) => (type === 'permission' ? (name === person.name ? person : null) : engine.getSchema(name)) ?? null,
      list: async () => [person],
    },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const security = new SecurityPlugin({ fallbackPermissionSet: person.name } as never);
  await security.init(ctx as never);
  await security.start(ctx as never);

  await engine.insert(BRANCH, { id: 'b1', name: 'North' }, SYS);
  await engine.insert(BRANCH, { id: 'b2', name: 'South' }, SYS);
  for (const [id, branch] of [['n1', 'b1'], ['s1', 'b2']]) {
    await engine.insert(CUSTOMER, { id, code: `C-${id}`, branch, name: 'Acme', note: 'old', discount: 1 }, SYS);
  }

  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ ...PERSON });
  rest.registerRoutes();
  const call = async (method: string, path: string, params: Record<string, string>, body?: unknown) => {
    const route = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/data/${path}`) as any;
    const res = makeRes();
    await route.handler({ params, body, query: {}, headers: {} } as any, res);
    return res._json;
  };
  const imp = (body: Record<string, unknown>) => call('POST', ':object/import', { object: CUSTOMER }, { format: 'json', ...body });
  return {
    engine, call, imp,
    /** The SAME rows, dry run then import. */
    bothWays: async (rows: unknown[], how: Record<string, unknown>) => ({
      dry: await imp({ rows, ...how, dryRun: true }),
      real: await imp({ rows, ...how }),
    }),
    stored: (id: string) => engine.findOne(CUSTOMER, { where: { id }, ...(SYS as object) }),
  };
}

const said = (report: any) => report.results.map(({ row, ok, action, code }: any) => ({ row, ok, action, ...(code ? { code } : {}) }));
const updated = (row: number) => ({ row, ok: true, action: 'updated' });
const denied = (row: number) => ({ row, ok: false, action: 'failed', code: 'PERMISSION_DENIED' });

describe('[#45679] an import by a key, as a person who may not edit the key', () => {
  it.each(['update', 'upsert'])('%s: a row found by its code is stored, and the dry run says so', async (writeMode) => {
    const door = await boot();
    const { dry, real } = await door.bothWays([{ code: 'C-n1', note: 'new', discount: '7' }], { writeMode, matchFields: ['code'] });

    expect(said(real)).toEqual([updated(1)]);
    expect(said(dry)).toEqual(said(real));
    expect(await door.stored('n1')).toMatchObject({ code: 'C-n1', name: 'Acme', note: 'new', discount: 7 });
  });

  it.each(['update', 'upsert'])('%s: the same for a key of two fields, one of them a lookup', async (writeMode) => {
    const door = await boot();
    const { dry, real } = await door.bothWays(
      [{ name: 'Acme', branch: 'South', note: 'new' }], { writeMode, matchFields: ['name', 'branch'] },
    );

    expect(said(real)).toEqual([updated(1)]);
    expect(said(dry)).toEqual(said(real));
    expect(await door.stored('s1')).toMatchObject({ branch: 'b2', note: 'new' });
    expect(await door.stored('n1')).toMatchObject({ branch: 'b1', note: 'old' });
  });

  it('a row that holds only its key is stored as before', async () => {
    const door = await boot();
    const { dry, real } = await door.bothWays([{ code: 'C-n1' }], { writeMode: 'update', matchFields: ['code'] });

    expect(said(real)).toEqual([updated(1)]);
    expect(said(dry)).toEqual(said(real));
    expect(await door.stored('n1')).toMatchObject({ code: 'C-n1', note: 'old' });
  });

  it('a row that sets another field the person may not edit is refused', async () => {
    const door = await boot();
    const { dry, real } = await door.bothWays(
      [{ code: 'C-n1', name: 'Other', note: 'new' }], { writeMode: 'update', matchFields: ['code'] },
    );

    expect(said(real)).toEqual([denied(1)]);
    expect(said(dry)).toEqual(said(real));
    expect(await door.stored('n1')).toMatchObject({ name: 'Acme', note: 'old' });
  });

  it('an upsert row that creates a record is still judged on the key', async () => {
    const door = await boot();
    const { dry, real } = await door.bothWays(
      [{ code: 'C-9', note: 'new' }, { code: 'C-n1', note: 'new' }], { writeMode: 'upsert', matchFields: ['code'] },
    );

    expect(said(real)).toEqual([denied(1), updated(2)]);
    expect(said(dry)).toEqual(said(real));
  });

  it('a person who may not edit the object is refused, also for a row that holds only its key', async () => {
    const door = await boot(READER);
    const real = await door.imp({ rows: [{ code: 'C-n1' }, { code: 'C-s1', note: 'new' }], writeMode: 'update', matchFields: ['code'] });

    expect(said(real)).toEqual([denied(1), denied(2)]);
  });

  it('the undo of the import puts back what it changed', async () => {
    const door = await boot();
    const { jobId } = await door.call('POST', ':object/import/jobs', { object: CUSTOMER }, {
      format: 'json', rows: [{ code: 'C-n1', note: 'new', discount: 7 }, { code: 'C-s1' }], writeMode: 'update', matchFields: ['code'],
    });
    await vi.waitFor(async () => {
      const job = await door.call('GET', 'import/jobs/:jobId', { jobId });
      expect(job).toMatchObject({ status: 'succeeded', updated: 2, errors: 0, undoable: true });
    });
    expect(await door.stored('n1')).toMatchObject({ note: 'new', discount: 7 });

    const undone = await door.call('POST', 'import/jobs/:jobId/undo', { jobId });
    expect(undone).toMatchObject({ success: true, restored: 2, failed: 0 });
    expect(await door.stored('n1')).toMatchObject({ code: 'C-n1', note: 'old', discount: 1 });
  });
});
