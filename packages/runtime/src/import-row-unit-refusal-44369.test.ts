// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44369] A row with a wrong unit code says why. For an unknown, a retired, a
 * wrong-dimension and a missing unit, the dry run, the commit and
 * `POST /data/:object` answer one sentence and one code. Read through the
 * public doors over a real {@link ObjectQL}, the real `sys_unit` and SQLite.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysUnit } from '@objectstack/platform-objects/system';
import { RestServer } from '@objectstack/rest';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'item_44369';
const ITEM = {
  name: OBJECT, label: 'Item',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    title: { name: 'title', type: 'text' as const },
    base_unit: { name: 'base_unit', type: 'text' as const, unitConfig: { unitMode: 'code' } },
    weight_unit: { name: 'weight_unit', type: 'text' as const },
    weight: { name: 'weight', type: 'number' as const, unitConfig: { unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass' } },
  },
};

let engine: ObjectQL;
let call: (path: string, body: unknown) => Promise<{ status: number; body: any }>;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject(ITEM as any);
  engine.registry.registerObject(SysUnit as any);
  await installDefaultOrganization(engine as any);
  await engine.getDriverForObject('sys_unit')!.create('sys_unit', {
    id: 'u1', organization_id: DEFAULT_ORGANIZATION_ID, code: 'SACK_50', dimension: 'mass', ratio: 50, retired: true,
  });
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user', tenantId: DEFAULT_ORGANIZATION_ID });
  rest.registerRoutes();
  call = async (path, body) => {
    const res: any = { header: () => res, status: (c: number) => { res._status = c; return res; }, json: (b: any) => { res._json = b; return res; } };
    await rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === path)!
      .handler({ params: { object: OBJECT }, body, query: {}, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
});
afterAll(async () => { await engine.destroy(); });

const CASES = [
  ['an unknown unit', { base_unit: 'pcs' }, 'ERR_UNIT_CODE_UNKNOWN', 'base_unit', "'base_unit' holds 'pcs', which is not a unit code"],
  ['a retired unit', { weight: 1, weight_unit: 'SACK_50' }, 'ERR_UNIT_CODE_RETIRED', 'weight_unit', 'that is retired'],
  ['a unit of another dimension', { weight: 1, weight_unit: 'MTR' }, 'ERR_UNIT_DIMENSION_MISMATCH', 'weight_unit', "unitDimension 'mass'"],
  ['a missing unit', { weight: 1 }, 'ERR_UNIT_CODE_REQUIRED', 'weight_unit', "'weight_unit' is blank"],
] as const;

describe('[#44369] the import row answers a refused unit as the create door does', () => {
  it.each(CASES)('%s', async (_label, cells, code, field, says) => {
    const row = { title: 't', ...cells };
    const door = await call('/api/v1/data/:object', row);
    expect(door.status, JSON.stringify(door.body)).toBe(400);
    expect(door.body.code).toBe(code);
    expect(door.body.error).toContain(says);

    for (const dryRun of [true, false]) {
      const r = await call('/api/v1/data/:object/import', { format: 'json', dryRun, rows: [row, { title: 'ok', base_unit: 'KGM' }] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.results[0], `dryRun: ${dryRun}`).toEqual({ row: 1, ok: false, action: 'failed', code, field, error: door.body.error });
      expect(r.body.results[1]).toMatchObject({ row: 2, ok: true, action: 'created' });
    }
  });

  it('an update beside a stored code that is no unit: preview and commit show the same whole sentence', async () => {
    await engine.getDriverForObject(OBJECT)!.create(OBJECT, { id: 'old', organization_id: DEFAULT_ORGANIZATION_ID, title: 'old', weight_unit: 'kilo' });
    const run = async (dryRun: boolean) => (await call('/api/v1/data/:object/import', {
      format: 'json', dryRun, rows: [{ id: 'old', weight: 2 }], writeMode: 'upsert', matchFields: ['id'],
    })).body.results[0];
    const preview = await run(true);
    expect(preview).toMatchObject({ ok: false, code: 'ERR_UNIT_CODE_UNKNOWN', field: 'weight_unit' });
    expect(preview.error).toContain('os migrate unit-codes');
    expect(await run(false)).toEqual(preview);
  });
});
